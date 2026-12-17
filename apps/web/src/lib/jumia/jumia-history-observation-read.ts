import 'server-only';
import type { JumiaHistoryLifecycleScope } from '@/schemas/jumia/history-lifecycle';

export type JumiaHistoryPageReadRequest = Readonly<{
  /** Trusted credential/environment binding; only query goes on the wire. */
  scope: Readonly<JumiaHistoryLifecycleScope>;
  query: Readonly<{ shopId: string; sellerSku: string; cursor: string | null }>;
  signal: AbortSignal;
  /** Absolute Unix time in milliseconds. */
  deadline: number;
  maxDecodedBytes: number;
  /** Invoke immediately before each physical GET, including retry attempts. */
  admitGet: () => boolean;
}>;

/**
 * A trusted transport port, not caller-provided code. Bind credentials to scope
 * and build only the fixed Retrieve Products GET with the given query; use the
 * cursor only as a query value. Never hide retries or follow redirects. Honor
 * the signal and cap decoded bytes while reading, including failed attempts.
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
  open: () => boolean
): Promise<Uint8Array | null> {
  if (!open()) return null;
  let pending = true;
  let used = false;
  let denied = false;
  const admitGet = () => {
    if (!pending || !open() || !admit()) {
      denied = true;
      return false;
    }
    used = true;
    return true;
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
      used &&
      !denied &&
      reply?.kind === 'page' &&
      reply.bytes instanceof Uint8Array &&
      reply.bytes.byteLength > 0 &&
      reply.bytes.byteLength <= request.maxDecodedBytes
      ? reply.bytes
      : null;
  } catch {
    return null;
  } finally {
    pending = false;
    request.signal.removeEventListener('abort', interrupt);
  }
}
