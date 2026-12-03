import 'server-only';
import { Buffer } from 'node:buffer';
import { JumiaProductsResponseSchema } from '@/schemas/jumia/catalog';
import { getJumiaBaseUrl, type JumiaEnvironment } from './helpers';
import { attemptedJumiaPreflightFailure as attempted } from './jumia-preflight-attempt-failure';

type Query = Readonly<{
  shopId: string;
  sellerSku: string;
  cursor: string | null;
}>;
type Destination = Readonly<{
  environment: JumiaEnvironment;
  shopId: string;
  businessClientCode: string;
}>;
type Credential = Destination & Readonly<{ accessToken: string }>;
type Budget = Readonly<{ deadline: number; signal: AbortSignal }>;
type Send = (url: string, options: RequestInit) => Promise<Response>;
type Failure =
  | Readonly<{
      kind: 'temporary-failure';
      phase: 'not-sent';
      reason: 'binding' | 'deadline' | 'used' | 'admission';
    }>
  | ReturnType<typeof attempted>;
type Reply = { kind: 'success'; body: unknown } | Failure;
type BodyRead =
  | { kind: 'read'; text: string }
  | { kind: 'deadline' | 'malformed' };

// This is a one-SKU read, not bulk catalog import. Stop at 1 MiB of decoded
// bytes and a bounded JSON tree before the full schema can amplify errors.
// Pages above either budget are inconclusive, never evidence of absence.
const MAX_RESPONSE_BYTES = 1_048_576;
const MAX_JSON_NODES = 8192;
const MAX_TIMER_MS = 2_147_483_647;

function exactText(value: unknown, maxBytes: number): value is string {
  return (
    typeof value === 'string' &&
    value.trim().length > 0 &&
    !value.includes('\0') &&
    Buffer.byteLength(value) <= maxBytes &&
    Buffer.from(value).toString() === value
  );
}

function discard(body?: Pick<ReadableStream<Uint8Array>, 'cancel'> | null) {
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
    discard(body);
    return { kind: budget ? 'malformed' : 'deadline' };
  }
  let reader: ReadableStreamDefaultReader<Uint8Array>;
  try {
    reader = body.getReader();
  } catch {
    discard(body);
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
    if (result.kind !== 'read') discard(reader);
    return result;
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', stop);
    reader.releaseLock();
  }
}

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

/**
 * Binds one request to credential metadata already verified by the scheduler.
 * Retrieve Products has only shop scope; the business client is not a query
 * parameter and a response does not prove that client's identity.
 */
export function createJumiaPreflightLookupTransport(
  scope: Destination & Query,
  credential: Credential,
  send: Send
): (query: Query, budget: Budget, admit: () => boolean) => Promise<Reply> {
  const { environment, shopId, businessClientCode, sellerSku, cursor } = scope;
  const { accessToken } = credential;
  if (
    (environment !== 'production' && environment !== 'staging') ||
    !exactText(shopId, 2048) ||
    !exactText(businessClientCode, 2048) ||
    !exactText(sellerSku, 512) ||
    (cursor !== null && !exactText(cursor, 2048)) ||
    credential.environment !== environment ||
    credential.shopId !== shopId ||
    credential.businessClientCode !== businessClientCode ||
    typeof accessToken !== 'string' ||
    accessToken.length > 8192 ||
    !/^[\w.~+/-]+=*$/.test(accessToken) ||
    typeof send !== 'function'
  ) {
    return async () => ({
      kind: 'temporary-failure',
      phase: 'not-sent',
      reason: 'binding',
    });
  }

  const url = new URL('/catalog/products', getJumiaBaseUrl(environment));
  url.searchParams.set('shopId', shopId);
  url.searchParams.set('sellerSku', sellerSku);
  if (cursor !== null) url.searchParams.set('token', cursor);
  const requestUrl = url.toString();
  let used = false;

  return async (query, budget, admit) => {
    if (used)
      return { kind: 'temporary-failure', phase: 'not-sent', reason: 'used' };
    if (
      query?.shopId !== shopId ||
      query.sellerSku !== sellerSku ||
      query.cursor !== cursor
    ) {
      return {
        kind: 'temporary-failure',
        phase: 'not-sent',
        reason: 'binding',
      };
    }
    const { signal, deadline } = budget;
    let lastNow = -1;
    const remaining = () => {
      const now = performance.now();
      if (
        !(signal instanceof AbortSignal) ||
        signal.aborted ||
        !Number.isFinite(deadline) ||
        !Number.isFinite(now) ||
        now < 0 ||
        now < lastNow ||
        now >= deadline ||
        deadline - now > MAX_TIMER_MS
      ) {
        return 0;
      }
      lastNow = now;
      return deadline - now;
    };
    if (!remaining()) {
      return {
        kind: 'temporary-failure',
        phase: 'not-sent',
        reason: 'deadline',
      };
    }

    const options: RequestInit = {
      method: 'GET',
      // Do not follow redirects, but keep their status distinguishable from
      // retryable fetch rejections.
      redirect: 'manual',
      cache: 'no-store',
      signal,
      headers: {
        Authorization: `Bearer ${accessToken}`,
        Accept: 'application/json',
      },
    };
    used = true;
    let allowed: boolean;
    try {
      allowed = admit() === true;
    } catch {
      allowed = false;
    }
    if (!allowed) {
      return {
        kind: 'temporary-failure',
        phase: 'not-sent',
        reason: 'admission',
      };
    }
    let response: Response;
    try {
      response = await send(requestUrl, options);
    } catch {
      return attempted(remaining() ? 'transport' : 'deadline');
    }
    if (!remaining()) {
      discard(response?.body);
      return attempted('deadline');
    }
    const exactResponse =
      response &&
      !response.redirected &&
      (!response.url || response.url === requestUrl);
    if (!exactResponse || response.status !== 200) {
      discard(response?.body);
      return attempted('upstream', exactResponse ? response : undefined);
    }

    const read = await readBoundedBody(response, signal, remaining);
    if (read.kind !== 'read') return attempted(read.kind);
    if (!remaining()) return attempted('deadline');
    let page: unknown;
    try {
      page = JSON.parse(read.text);
    } catch {
      return attempted(remaining() ? 'malformed' : 'deadline');
    }
    if (!remaining()) return attempted('deadline');
    const bounded = boundedJsonTree(page);
    if (!remaining()) return attempted('deadline');
    if (!bounded) return attempted('malformed');
    const result = JumiaProductsResponseSchema.safeParse(page);
    if (!remaining()) return attempted('deadline');
    return result.success
      ? { kind: 'success', body: result.data }
      : attempted('malformed');
  };
}
