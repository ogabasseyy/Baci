import { pipeJsonRender } from '@json-render/core';
import {
  createUIMessageStream,
  createUIMessageStreamResponse,
  type ModelMessage,
  type ToolSet,
  type UIMessageChunk,
} from 'ai';
import type { MerchantAgentProviderEntry } from '@/ai/merchant-agent-provider-chain';
import { runMerchantAgentProviderAttempt } from './stream-merchant-agent-attempt';
import {
  isMeaningfulUIMessageChunk,
  isRetryableMerchantAgentError,
  SAFE_PROVIDER_ERROR_MESSAGE,
} from './stream-merchant-agent-classification';

export { isMeaningfulUIMessageChunk, isRetryableMerchantAgentError };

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
        const outcome = await runMerchantAgentProviderAttempt({
          provider: providers[index],
          nextProviderName: providers[index + 1]?.name,
          hasNextProvider: index < providers.length - 1,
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
        });
        if (outcome === 'done') return;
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
