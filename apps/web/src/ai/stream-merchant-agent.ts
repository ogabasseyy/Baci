import { pipeJsonRender } from '@json-render/core';
import {
  APICallError,
  createUIMessageStream,
  createUIMessageStreamResponse,
  type ModelMessage,
  stepCountIs,
  streamText,
  type ToolSet,
  type UIMessageChunk,
} from 'ai';
import type { MerchantAgentProviderEntry } from '@/ai/merchant-agent-provider-chain';
import { logger } from '@/lib/logger';

const SAFE_PROVIDER_ERROR_MESSAGE =
  'The assistant is temporarily unavailable. Please try again.';

const FRAMING_CHUNK_TYPES = new Set<string>([
  'start',
  'start-step',
  'text-start',
  'reasoning-start',
]);

const RETRYABLE_HTTP_STATUSES = new Set<number>([408, 429, 500, 502, 503, 504]);

const RETRYABLE_MESSAGE_PATTERNS = [
  /\b(429|500|502|503|504|408)\b/i,
  /rate.?limit|quota|insufficient_quota|credit_balance_exhausted|no credits remaining|resource.?exhausted|too many requests/i,
  /overloaded|temporar(?:y|ily) unavailable|service unavailable/i,
  /timeout|timed out|etimedout|econnreset|econnrefused|fetch failed|network/i,
  /model.*not found|deprecated|unsupported model/i,
];

const MEANINGFUL_TOOL_OR_MEDIA_TYPES = new Set<string>([
  'tool-input-start',
  'tool-input-delta',
  'tool-input-available',
  'tool-output-available',
  'tool-output-error',
  'file',
  'source-url',
  'source-document',
]);

export function isMeaningfulUIMessageChunk(chunk: UIMessageChunk): boolean {
  if (chunk.type === 'text-delta' || chunk.type === 'reasoning-delta') {
    return typeof chunk.delta === 'string' && chunk.delta.length > 0;
  }
  return (
    MEANINGFUL_TOOL_OR_MEDIA_TYPES.has(chunk.type) ||
    chunk.type.startsWith('data-')
  );
}

export function isRetryableMerchantAgentError(error: unknown): boolean {
  if (!error) return false;
  if (APICallError.isInstance(error)) {
    if (error.isRetryable) return true;
    if (
      typeof error.statusCode === 'number' &&
      RETRYABLE_HTTP_STATUSES.has(error.statusCode)
    ) {
      return true;
    }
    if (error.statusCode === 404) {
      return true;
    }
  }
  if (typeof error === 'object' && error !== null) {
    const record = error as Record<string, unknown>;
    if (
      typeof record.statusCode === 'number' &&
      (RETRYABLE_HTTP_STATUSES.has(record.statusCode) ||
        record.statusCode === 404)
    ) {
      return true;
    }
    if (record.isRetryable === true) {
      return true;
    }
    if ('cause' in record && isRetryableMerchantAgentError(record.cause)) {
      return true;
    }
    if ('error' in record && isRetryableMerchantAgentError(record.error)) {
      return true;
    }
    const nestedFields = [record.type, record.code, record.message]
      .filter((value): value is string => typeof value === 'string')
      .join(' ');
    if (
      nestedFields.length > 0 &&
      RETRYABLE_MESSAGE_PATTERNS.some((pattern) => pattern.test(nestedFields))
    ) {
      return true;
    }
  }
  const message =
    error instanceof Error
      ? error.message
      : typeof error === 'string'
        ? error
        : '';
  return RETRYABLE_MESSAGE_PATTERNS.some((pattern) => pattern.test(message));
}

const DEFAULT_PROVIDER_ATTEMPT_TIMEOUT_MS = 12_000;

export interface StreamMerchantAgentOptions<TOOLS extends ToolSet> {
  providers: readonly MerchantAgentProviderEntry[];
  system: string;
  messages: ModelMessage[];
  tools: TOOLS;
  abortSignal?: AbortSignal;
  attemptTimeoutMs?: number;
  maxSteps?: number;
  sideEffectStarted: () => boolean;
  onProviderSelected?: (providerName: string) => void;
  onProviderFailed?: (providerName: string, error: unknown) => void;
}

/**
 * Streams a Merchant Agent UIMessage response across the configured provider chain.
 *
 * Failover guarantees (verified against ai@6.0.205):
 * - Buffers framing chunks (`start`, `start-step`, `text-start`, `reasoning-start`)
 *   until the first meaningful chunk arrives.
 * - Captures and classifies the raw provider error BEFORE masking it in `onError`.
 * - Retries the next provider ONLY when:
 *   1. No meaningful output has been emitted yet (`!committed`), AND
 *   2. No tool side effect has started (`!sideEffectStarted()`), AND
 *   3. The caller has not aborted (`!abortSignal?.aborted`), AND
 *   4. The error is retryable.
 */
export function createMerchantAgentUIMessageStream<TOOLS extends ToolSet>(
  options: StreamMerchantAgentOptions<TOOLS>
): ReadableStream<UIMessageChunk> {
  const {
    providers,
    system,
    messages,
    tools,
    abortSignal,
    attemptTimeoutMs = DEFAULT_PROVIDER_ATTEMPT_TIMEOUT_MS,
    maxSteps = 5,
    sideEffectStarted,
    onProviderSelected,
    onProviderFailed,
  } = options;

  const consumerCancelController = new AbortController();
  const onOuterAbort = () => {
    consumerCancelController.abort(abortSignal?.reason);
  };
  if (abortSignal) {
    if (abortSignal.aborted) {
      consumerCancelController.abort(abortSignal.reason);
    } else {
      abortSignal.addEventListener('abort', onOuterAbort, { once: true });
    }
  }
  const effectiveAbortSignal = consumerCancelController.signal;

  const innerStream = createUIMessageStream({
    onError: () => SAFE_PROVIDER_ERROR_MESSAGE,
    execute: async ({ writer }) => {
      if (providers.length === 0) {
        writer.write({ type: 'start' });
        writer.write({
          type: 'error',
          errorText: SAFE_PROVIDER_ERROR_MESSAGE,
        });
        return;
      }

      let startEmitted = false;
      const emitStartOnce = () => {
        if (!startEmitted) {
          writer.write({ type: 'start' });
          startEmitted = true;
        }
      };

      for (let index = 0; index < providers.length; index += 1) {
        if (effectiveAbortSignal.aborted) return;
        const provider = providers[index];
        const hasNextProvider = index < providers.length - 1;

        let capturedRawError: unknown = null;
        let committed = false;
        let attemptTimedOut = false;
        const bufferedFraming: UIMessageChunk[] = [];

        const attemptController = new AbortController();
        const onCallerAbort = () => {
          attemptController.abort(effectiveAbortSignal.reason);
        };
        if (effectiveAbortSignal.aborted) {
          attemptController.abort(effectiveAbortSignal.reason);
        } else {
          effectiveAbortSignal.addEventListener('abort', onCallerAbort, {
            once: true,
          });
        }

        let attemptTimer: ReturnType<typeof setTimeout> | null =
          attemptTimeoutMs > 0
            ? setTimeout(() => {
                if (!committed && !effectiveAbortSignal.aborted) {
                  attemptTimedOut = true;
                  attemptController.abort(
                    new Error(
                      `Provider attempt timed out after ${attemptTimeoutMs}ms`
                    )
                  );
                }
              }, attemptTimeoutMs)
            : null;

        const clearAttemptTimer = () => {
          if (attemptTimer !== null) {
            clearTimeout(attemptTimer);
            attemptTimer = null;
          }
        };

        const cleanupAttemptGuards = () => {
          clearAttemptTimer();
          effectiveAbortSignal.removeEventListener('abort', onCallerAbort);
        };

        const flushCommittedBuffer = () => {
          clearAttemptTimer();
          emitStartOnce();
          for (const frame of bufferedFraming) {
            if (frame.type !== 'start') {
              writer.write(frame);
            }
          }
          bufferedFraming.length = 0;
          committed = true;
        };

        try {
          const result = streamText({
            model: provider.model,
            system,
            messages,
            tools,
            stopWhen: stepCountIs(maxSteps),
            maxRetries: 0,
            abortSignal: attemptController.signal,
            providerOptions: provider.providerOptions,
          });

          const uiStream = result.toUIMessageStream({
            sendStart: false,
            onError: (rawError) => {
              capturedRawError = rawError;
              return SAFE_PROVIDER_ERROR_MESSAGE;
            },
          });

          const reader = uiStream.getReader();
          let shouldFailover = false;
          const onCancelReader = () => {
            void reader.cancel(effectiveAbortSignal.reason).catch(() => {
              // Best-effort cancellation of inner provider reader
            });
          };
          effectiveAbortSignal.addEventListener('abort', onCancelReader, {
            once: true,
          });

          try {
            while (true) {
              const { done, value: chunk } = await reader.read();
              if (done || effectiveAbortSignal.aborted) break;

              if (chunk.type === 'error') {
                const rawErr = attemptTimedOut
                  ? new Error(
                      `Provider attempt timed out after ${attemptTimeoutMs}ms`
                    )
                  : (capturedRawError ?? new Error(chunk.errorText));
                onProviderFailed?.(provider.name, rawErr);

                const canFailover =
                  !committed &&
                  !sideEffectStarted() &&
                  !effectiveAbortSignal.aborted &&
                  hasNextProvider &&
                  (attemptTimedOut || isRetryableMerchantAgentError(rawErr));

                if (canFailover) {
                  shouldFailover = true;
                  await reader.cancel();
                  break;
                }

                if (!committed) {
                  emitStartOnce();
                }
                writer.write({
                  type: 'error',
                  errorText: SAFE_PROVIDER_ERROR_MESSAGE,
                });
                return;
              }

              if (chunk.type === 'abort' && attemptTimedOut && !committed) {
                const timeoutErr = new Error(
                  `Provider attempt timed out after ${attemptTimeoutMs}ms`
                );
                onProviderFailed?.(provider.name, timeoutErr);
                if (
                  !sideEffectStarted() &&
                  !effectiveAbortSignal.aborted &&
                  hasNextProvider
                ) {
                  shouldFailover = true;
                  await reader.cancel();
                  break;
                }
                emitStartOnce();
                writer.write({
                  type: 'error',
                  errorText: SAFE_PROVIDER_ERROR_MESSAGE,
                });
                return;
              }

              if (!committed) {
                if (FRAMING_CHUNK_TYPES.has(chunk.type)) {
                  bufferedFraming.push(chunk);
                  continue;
                }
                if (isMeaningfulUIMessageChunk(chunk)) {
                  onProviderSelected?.(provider.name);
                  flushCommittedBuffer();
                  writer.write(chunk);
                  continue;
                }
                // Non-framing lifecycle chunks and empty deltas must not commit the stream
                if (
                  chunk.type === 'finish' ||
                  chunk.type === 'finish-step' ||
                  chunk.type === 'text-end' ||
                  chunk.type === 'reasoning-end' ||
                  ((chunk.type === 'text-delta' ||
                    chunk.type === 'reasoning-delta') &&
                    chunk.delta.length === 0)
                ) {
                  bufferedFraming.push(chunk);
                  continue;
                }
                flushCommittedBuffer();
                writer.write(chunk);
                continue;
              }

              writer.write(chunk);
            }
          } finally {
            effectiveAbortSignal.removeEventListener('abort', onCancelReader);
            reader.releaseLock();
            cleanupAttemptGuards();
          }

          if (effectiveAbortSignal.aborted) return;

          if (shouldFailover) {
            logger.warn({
              message: 'Merchant agent failing over before meaningful output',
              failedProvider: provider.name,
              nextProvider: providers[index + 1]?.name,
            });
            continue;
          }

          if (!committed && attemptTimedOut) {
            const timeoutErr = new Error(
              `Provider attempt timed out after ${attemptTimeoutMs}ms`
            );
            onProviderFailed?.(provider.name, timeoutErr);
            if (
              !sideEffectStarted() &&
              !effectiveAbortSignal.aborted &&
              hasNextProvider
            ) {
              logger.warn({
                message:
                  'Merchant agent provider attempt timed out before output',
                failedProvider: provider.name,
                nextProvider: providers[index + 1]?.name,
              });
              continue;
            }
            emitStartOnce();
            writer.write({
              type: 'error',
              errorText: SAFE_PROVIDER_ERROR_MESSAGE,
            });
            return;
          }

          if (!committed && bufferedFraming.length > 0) {
            onProviderSelected?.(provider.name);
            flushCommittedBuffer();
          }
          return;
        } catch (thrownError) {
          cleanupAttemptGuards();
          if (effectiveAbortSignal.aborted) return;
          const effectiveError = attemptTimedOut
            ? new Error(
                `Provider attempt timed out after ${attemptTimeoutMs}ms`
              )
            : thrownError;
          onProviderFailed?.(provider.name, effectiveError);

          const canFailover =
            !committed &&
            !sideEffectStarted() &&
            !effectiveAbortSignal.aborted &&
            hasNextProvider &&
            (attemptTimedOut || isRetryableMerchantAgentError(effectiveError));

          if (canFailover) {
            logger.warn({
              message:
                'Merchant agent caught stream exception and failed over cleanly',
              failedProvider: provider.name,
              nextProvider: providers[index + 1]?.name,
            });
            continue;
          }

          if (!committed) {
            emitStartOnce();
          }
          writer.write({
            type: 'error',
            errorText: SAFE_PROVIDER_ERROR_MESSAGE,
          });
          return;
        }
      }
    },
  });

  // Propagate consumer-initiated cancellation to the active provider attempt and clean up idempotently.
  let innerReader: ReadableStreamDefaultReader<UIMessageChunk> | null = null;
  let cleanedUp = false;
  const cleanupOuter = () => {
    if (cleanedUp) return;
    cleanedUp = true;
    abortSignal?.removeEventListener('abort', onOuterAbort);
    if (innerReader) {
      innerReader.releaseLock();
      innerReader = null;
    }
  };

  return new ReadableStream<UIMessageChunk>({
    start() {
      innerReader = innerStream.getReader();
    },
    async pull(controller) {
      if (!innerReader) {
        controller.close();
        return;
      }
      try {
        const { done, value } = await innerReader.read();
        if (done) {
          cleanupOuter();
          controller.close();
          return;
        }
        controller.enqueue(value);
      } catch (err) {
        cleanupOuter();
        controller.error(err);
      }
    },
    async cancel(reason) {
      if (!consumerCancelController.signal.aborted) {
        consumerCancelController.abort(reason);
      }
      if (innerReader) {
        try {
          await innerReader.cancel(reason);
        } catch {
          // Best-effort cancellation of inner UI stream
        }
      }
      cleanupOuter();
    },
  });
}

export function createMerchantAgentStreamResponse<TOOLS extends ToolSet>(
  options: StreamMerchantAgentOptions<TOOLS>,
  headers?: HeadersInit
): Response {
  const stream = pipeJsonRender(createMerchantAgentUIMessageStream(options));
  return createUIMessageStreamResponse({
    stream,
    headers,
  });
}
