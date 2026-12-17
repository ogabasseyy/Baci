import 'server-only';
import type { JumiaHistoryGetPermit } from './jumia-history-observation-read';
import { discardJumiaPreflightBody } from './jumia-preflight-bounded-json';

/** Validate the transport receipt without parsing, logging, or re-encoding
 * its body. Only the observation parser interprets the admitted bytes. */
export async function readJumiaHistoryCatalogBody(
  response: Response,
  url: string,
  {
    signal,
    open,
    maxDecodedBytes,
    permit,
  }: Readonly<{
    signal: AbortSignal;
    open: () => boolean;
    maxDecodedBytes: number;
    permit: JumiaHistoryGetPermit | null;
  }>
): Promise<Uint8Array | null> {
  const { body, headers, status } = response;
  const lengthHeader = headers.get('content-length');
  const length = lengthHeader === null ? null : Number(lengthHeader);
  const encoding = headers.get('content-encoding');
  if (
    !open() ||
    !permit ||
    status !== 200 ||
    response.bodyUsed ||
    response.redirected ||
    response.url !== url ||
    headers.has('content-range') ||
    (encoding !== null && encoding.toLowerCase() !== 'identity') ||
    (lengthHeader !== null && !/^\d+$/u.test(lengthHeader)) ||
    (length !== null && (length <= 0 || length > maxDecodedBytes)) ||
    !body ||
    body.locked
  ) {
    discardJumiaPreflightBody(body);
    return null;
  }

  const reader = body.getReader();
  const cancel = () => discardJumiaPreflightBody(reader);
  signal.addEventListener('abort', cancel, { once: true });
  try {
    const buffer = new Uint8Array(length ?? maxDecodedBytes);
    let used = 0;
    while (open()) {
      const { value, done } = await reader.read();
      if (!open()) break;
      if (done) {
        return used > 0 && (length === null || used === length)
          ? buffer.subarray(0, used)
          : null;
      }
      if (
        !(value instanceof Uint8Array) ||
        value.byteLength <= 0 ||
        permit.consumeDecodedBytes(value.byteLength) !== true ||
        value.byteLength > buffer.byteLength - used ||
        !open()
      )
        break;
      buffer.set(value, used);
      used += value.byteLength;
    }
    return null;
  } catch {
    return null;
  } finally {
    signal.removeEventListener('abort', cancel);
    cancel();
    reader.releaseLock();
  }
}
