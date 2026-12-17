import 'server-only';
import type { JumiaHistoryLifecycleScope } from '@/schemas/jumia/history-lifecycle';

export type JumiaHistoryGetPermit = Readonly<{
  /** Charge each nonempty decoded chunk before retaining it, even on failure. */
  consumeDecodedBytes: (size: number) => boolean;
}>;

export type JumiaHistoryPageReadRequest = Readonly<{
  /** Trusted credential/environment binding; only query goes on the wire. */
  scope: Readonly<JumiaHistoryLifecycleScope>;
  query: Readonly<{ shopId: string; sellerSku: string; cursor: string | null }>;
  signal: AbortSignal;
  /** Absolute Unix time in milliseconds. */
  deadline: number;
  maxDecodedBytes: number;
  /** Obtain one permit immediately before each physical GET; null means stop. */
  admitGet: () => JumiaHistoryGetPermit | null;
}>;

/**
 * A trusted transport port, not caller-provided code. Bind credentials to scope
 * and build only the fixed Retrieve Products GET with the given query; use the
 * cursor only as a query value. Never hide retries or follow redirects. Honor
 * the signal and meter each attempt's decoded bytes as they are read. Attempt
 * sequentially; return the byte-for-byte body of the last admitted attempt.
 */
export type JumiaHistoryPageReader = (
  request: JumiaHistoryPageReadRequest
) => Promise<{ kind: 'page'; bytes: Uint8Array } | { kind: 'unavailable' }>;

export function createJumiaHistoryReadFence(
  callerSignal: AbortSignal,
  deadline: number,
  startedAt: number
) {
  const controller = new AbortController();
  const signal = AbortSignal.any([callerSignal, controller.signal]);
  const timer = setTimeout(
    () => controller.abort(),
    Math.max(0, deadline - Date.now())
  );
  const open = () => {
    const now = Date.now();
    return !signal.aborted && now >= startedAt && now < deadline;
  };
  return {
    signal,
    open,
    close() {
      clearTimeout(timer);
      controller.abort();
    },
  };
}

/** Stop waiting even when a reader ignores cancellation, and fence late sends. */
export async function readJumiaHistoryPage(
  readPage: JumiaHistoryPageReader,
  request: Omit<JumiaHistoryPageReadRequest, 'admitGet'>,
  admit: () => boolean,
  open: () => boolean,
  onSpent?: (decodedBytes: number) => void
): Promise<{ bytes: Uint8Array; consumedDecodedBytes: number } | null> {
  if (!open()) return null;
  let pending = true;
  let denied = false;
  let consumedDecodedBytes = 0;
  let current: { bytes: number } | undefined;
  const admitGet = (): JumiaHistoryGetPermit | null => {
    if (
      !pending ||
      denied ||
      !open() ||
      consumedDecodedBytes >= request.maxDecodedBytes ||
      !admit()
    ) {
      denied = true;
      return null;
    }
    const attempt = { bytes: 0 };
    current = attempt;
    return Object.freeze({
      consumeDecodedBytes(size: number) {
        if (
          !pending ||
          denied ||
          !open() ||
          current !== attempt ||
          !Number.isSafeInteger(size) ||
          size <= 0 ||
          size > request.maxDecodedBytes - consumedDecodedBytes
        ) {
          denied = true;
          return false;
        }
        attempt.bytes += size;
        consumedDecodedBytes += size;
        return true;
      },
    });
  };
  const interruption = Promise.withResolvers<null>();
  const interrupt = () => interruption.resolve(null);
  request.signal.addEventListener('abort', interrupt, { once: true });
  try {
    const reply = await Promise.race([
      readPage(Object.freeze({ ...request, admitGet })),
      interruption.promise,
    ]);
    return open() &&
      !denied &&
      reply?.kind === 'page' &&
      reply.bytes instanceof Uint8Array &&
      reply.bytes.byteLength > 0 &&
      reply.bytes.byteLength === current?.bytes
      ? { bytes: reply.bytes, consumedDecodedBytes }
      : null;
  } catch {
    return null;
  } finally {
    pending = false;
    request.signal.removeEventListener('abort', interrupt);
    onSpent?.(consumedDecodedBytes);
  }
}
