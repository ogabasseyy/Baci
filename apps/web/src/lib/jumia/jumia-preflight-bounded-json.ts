import 'server-only';
import { Buffer } from 'node:buffer';

type MalformedOrInterrupted = { kind: 'deadline' | 'malformed' };
type BodyRead = { kind: 'read'; text: string } | MalformedOrInterrupted;
type JsonRead = { kind: 'json'; body: unknown } | MalformedOrInterrupted;

// Bounded targeted preflight evidence, not a bulk import. Cap decoded bytes
// and all JSON nodes before a schema can amplify errors.
const MAX_RESPONSE_BYTES = 1_048_576;
const MAX_JSON_NODES = 8192;

export function discardJumiaPreflightBody(
  body?: Pick<ReadableStream<Uint8Array>, 'cancel'> | null
) {
  // Some transports don't settle cancellation promptly. Never wait for it.
  void body?.cancel().catch(() => undefined);
}

function overDeclaredLimit(headers: Headers): boolean {
  const length = headers.get('content-length');
  const encoding = headers.get('content-encoding');
  return (
    (!encoding || encoding.toLowerCase() === 'identity') &&
    length !== null &&
    /^\d+$/.test(length) &&
    Number(length) > MAX_RESPONSE_BYTES
  );
}

async function drainBody(
  reader: ReadableStreamDefaultReader<Uint8Array>,
  remaining: () => number
): Promise<BodyRead> {
  const data = Buffer.allocUnsafe(MAX_RESPONSE_BYTES);
  let used = 0;
  try {
    while (remaining()) {
      const { done, value } = await reader.read();
      if (!remaining()) return { kind: 'deadline' };
      if (done) {
        return {
          kind: 'read',
          text: new TextDecoder('utf-8', { fatal: true }).decode(
            data.subarray(0, used)
          ),
        };
      }
      if (
        !(value instanceof Uint8Array) ||
        value.byteLength > data.length - used
      )
        return { kind: 'malformed' };
      data.set(value, used);
      used += value.byteLength;
    }
    return { kind: 'deadline' };
  } catch {
    return { kind: remaining() ? 'malformed' : 'deadline' };
  }
}

async function readBoundedBody(
  response: Response,
  signal: AbortSignal,
  remaining: () => number
): Promise<BodyRead> {
  const budget = remaining();
  const body = response.body;
  if (!budget || !body || overDeclaredLimit(response.headers)) {
    discardJumiaPreflightBody(body);
    return { kind: budget ? 'malformed' : 'deadline' };
  }
  let reader: ReadableStreamDefaultReader<Uint8Array>;
  try {
    reader = body.getReader();
  } catch {
    discardJumiaPreflightBody(body);
    return { kind: 'malformed' };
  }
  let stop: () => void = () => undefined;
  const interrupted = new Promise<BodyRead>((resolve) => {
    stop = () => resolve({ kind: 'deadline' });
  });
  signal.addEventListener('abort', stop, { once: true });
  const timer = setTimeout(stop, Math.ceil(budget));
  try {
    // Race once for the whole stream, not once per chunk.
    const result = await Promise.race([
      drainBody(reader, remaining),
      interrupted,
    ]);
    if (result.kind !== 'read') discardJumiaPreflightBody(reader);
    return result;
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', stop);
    reader.releaseLock();
  }
}

// Some receipts need to reject ambiguous duplicate JSON keys before parsing.
export { readBoundedBody as readBoundedJumiaPreflightText };

function boundedJsonTree(root: unknown): boolean {
  const pending = [root];
  let nodes = 1;
  while (pending.length) {
    const value = pending.pop();
    if (typeof value === 'object' && value !== null) {
      const children = Array.isArray(value) ? value : Object.values(value);
      nodes += children.length;
      if (nodes > MAX_JSON_NODES) return false;
      for (const child of children) pending.push(child);
    }
  }
  return true;
}

export async function readBoundedJumiaPreflightJson(
  response: Response,
  signal: AbortSignal,
  remaining: () => number
): Promise<JsonRead> {
  const read = await readBoundedBody(response, signal, remaining);
  if (read.kind !== 'read') return read;
  if (!remaining()) return { kind: 'deadline' };
  let body: unknown;
  try {
    body = JSON.parse(read.text);
  } catch {
    return { kind: remaining() ? 'malformed' : 'deadline' };
  }
  if (!remaining()) return { kind: 'deadline' };
  const bounded = boundedJsonTree(body);
  if (!remaining()) return { kind: 'deadline' };
  return bounded ? { kind: 'json', body } : { kind: 'malformed' };
}
