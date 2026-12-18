import {
  type ModelMessage,
  stepCountIs,
  streamText,
  type ToolSet,
  type UIMessageChunk,
  type UIMessageStreamWriter,
} from 'ai';
import type { MerchantAgentProviderEntry } from '@/ai/merchant-agent-provider-chain';
import { logger } from '@/lib/logger';
import {
  isMeaningfulUIMessageChunk,
  isRetryableMerchantAgentError,
  SAFE_PROVIDER_ERROR_MESSAGE,
} from './stream-merchant-agent-classification';

const FRAMING_CHUNK_TYPES = new Set<string>([
  'start',
  'start-step',
  'text-start',
  'reasoning-start',
]);

export interface ProviderAttemptParams<TOOLS extends ToolSet> {
  provider: MerchantAgentProviderEntry;
  nextProviderName?: string;
  hasNextProvider: boolean;
  system: string;
  messages: ModelMessage[];
  tools: TOOLS;
  maxSteps: number;
  attemptTimeoutMs: number;
  effectiveAbortSignal: AbortSignal;
  writer: UIMessageStreamWriter;
  emitStartOnce: () => void;
  sideEffectStarted: () => boolean;
  onProviderSelected?: (providerName: string) => void;
  onProviderFailed?: (providerName: string, error: unknown) => void;
}

export async function runMerchantAgentProviderAttempt<TOOLS extends ToolSet>(
  params: ProviderAttemptParams<TOOLS>
): Promise<'done' | 'failover'> {
  const {
    provider,
    nextProviderName,
    hasNextProvider,
    system,
    messages,
    tools,
    maxSteps,
    attemptTimeoutMs,
    effectiveAbortSignal,
    writer,
    emitStartOnce,
    sideEffectStarted,
    onProviderSelected,
    onProviderFailed,
  } = params;

  let capturedRawError: unknown = null;
  let committed = false;
  let attemptTimedOut = false;
  const bufferedFraming: UIMessageChunk[] = [];

  const attemptController = new AbortController();
  const onCallerAbort = () =>
    attemptController.abort(effectiveAbortSignal.reason);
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
      if (frame.type !== 'start') writer.write(frame);
    }
    bufferedFraming.length = 0;
    committed = true;
  };
  const writeSafeError = () => {
    if (!committed) emitStartOnce();
    writer.write({ type: 'error', errorText: SAFE_PROVIDER_ERROR_MESSAGE });
  };
  const canFailoverError = (err: unknown) =>
    !committed &&
    !sideEffectStarted() &&
    !effectiveAbortSignal.aborted &&
    hasNextProvider &&
    (attemptTimedOut || isRetryableMerchantAgentError(err));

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
          if (canFailoverError(rawErr)) {
            shouldFailover = true;
            await reader.cancel();
            break;
          }
          writeSafeError();
          return 'done';
        }

        if (chunk.type === 'abort' && attemptTimedOut && !committed) {
          const timeoutErr = new Error(
            `Provider attempt timed out after ${attemptTimeoutMs}ms`
          );
          onProviderFailed?.(provider.name, timeoutErr);
          if (canFailoverError(timeoutErr)) {
            shouldFailover = true;
            await reader.cancel();
            break;
          }
          writeSafeError();
          return 'done';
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
        }
        writer.write(chunk);
      }
    } finally {
      effectiveAbortSignal.removeEventListener('abort', onCancelReader);
      reader.releaseLock();
      cleanupAttemptGuards();
    }

    if (effectiveAbortSignal.aborted) return 'done';
    if (shouldFailover) {
      logger.warn({
        message: 'Merchant agent failing over before meaningful output',
        failedProvider: provider.name,
        nextProvider: nextProviderName,
      });
      return 'failover';
    }
    if (!committed && attemptTimedOut) {
      const timeoutErr = new Error(
        `Provider attempt timed out after ${attemptTimeoutMs}ms`
      );
      onProviderFailed?.(provider.name, timeoutErr);
      if (canFailoverError(timeoutErr)) {
        logger.warn({
          message: 'Merchant agent provider attempt timed out before output',
          failedProvider: provider.name,
          nextProvider: nextProviderName,
        });
        return 'failover';
      }
      writeSafeError();
      return 'done';
    }
    if (!committed && bufferedFraming.length > 0) {
      onProviderSelected?.(provider.name);
      flushCommittedBuffer();
    }
    return 'done';
  } catch (thrownError) {
    cleanupAttemptGuards();
    if (effectiveAbortSignal.aborted) return 'done';
    const effectiveError = attemptTimedOut
      ? new Error(`Provider attempt timed out after ${attemptTimeoutMs}ms`)
      : thrownError;
    onProviderFailed?.(provider.name, effectiveError);
    if (canFailoverError(effectiveError)) {
      logger.warn({
        message:
          'Merchant agent caught stream exception and failed over cleanly',
        failedProvider: provider.name,
        nextProvider: nextProviderName,
      });
      return 'failover';
    }
    writeSafeError();
    return 'done';
  }
}
