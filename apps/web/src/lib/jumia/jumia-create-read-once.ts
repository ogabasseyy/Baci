import 'server-only';
import { isDeepStrictEqual } from 'node:util';
import { parseBoundedUniqueJumiaJson } from './jumia-bounded-unique-json';
import type {
  JumiaCreateSettlementFrame,
  JumiaCreateSettlementPorts,
  JumiaCreateSettlementRead,
  JumiaCreateSettlementReading,
  JumiaCreateSettlementWork,
} from './jumia-create-settlement';
import { createSettlementWorkSchema } from './jumia-create-settlement-state';
import { createJumiaDeadlineClock } from './jumia-deadline-clock';
import { discardJumiaPreflightBody as discard } from './jumia-preflight-bounded-json';
import { sendJumiaSingleHttpsAttempt } from './jumia-single-https-attempt';

const ORIGINS = {
  production: 'https://vendor-api.jumia.com',
  staging: 'https://vendor-api-staging.jumia.com',
} as const;
const MAX_BYTES = 1_048_576;
const MAX_READ_MS = 30_000;
const MAX_BIGINT = 9_223_372_036_854_775_807n;
const UNAVAILABLE = Object.freeze({
  status: 0,
  complete: false,
  hasContentRange: false,
  body: null,
});

type Credential = Readonly<{
  scope: JumiaCreateSettlementWork['scope'];
  activeBusinessClientCodes: readonly string[];
  accessToken: string;
  expiresAt: number;
}>;

function reservedRead(
  work: JumiaCreateSettlementWork
): JumiaCreateSettlementRead | null {
  const { checkpoint } = work;
  if (
    checkpoint.stage === 'finished' ||
    checkpoint.spent < 1 ||
    checkpoint.revision < checkpoint.spent
  )
    return null;
  if (checkpoint.stage === 'feed') return { kind: 'feed' };
  const row = checkpoint.rows.find((row) => row.kind === 'pending');
  if (!row || checkpoint.tokens.length >= checkpoint.spent) return null;
  return {
    kind: 'catalog',
    sellerSku: row.sellerSku,
    cursor: checkpoint.tokens.at(-1) ?? null,
  };
}

function requestUrl({ work, read }: JumiaCreateSettlementFrame): string {
  const origin = ORIGINS[work.scope.environment];
  if (read.kind === 'feed') return `${origin}/feeds/${work.feedId}`;
  const url = new URL('/catalog/products', origin);
  url.searchParams.set('shopId', work.scope.shopId);
  url.searchParams.set('sellerSku', read.sellerSku);
  if (read.cursor !== null) url.searchParams.set('token', read.cursor);
  return url.href;
}

async function readResponse(
  response: Response,
  url: string,
  signal: AbortSignal,
  open: () => boolean
): Promise<JumiaCreateSettlementReading> {
  const { body, headers, status } = response;
  if (!open() || response.redirected || response.url !== url) {
    discard(body);
    return UNAVAILABLE;
  }
  const hasContentRange = headers.has('content-range');
  const invalid = { status, hasContentRange, complete: false, body: null };
  const length = headers.get('content-length');
  const encoding = headers.get('content-encoding');
  if (
    status !== 200 ||
    hasContentRange ||
    (encoding !== null && encoding.toLowerCase() !== 'identity') ||
    (length !== null &&
      (!/^\d+$/u.test(length) || Number(length) > MAX_BYTES)) ||
    !body ||
    body.locked
  ) {
    discard(body);
    return invalid;
  }

  const buffer = new Uint8Array(MAX_BYTES);
  let size = 0;
  const reader = body.getReader();
  const cancel = () => discard(reader);
  signal.addEventListener('abort', cancel, { once: true });
  try {
    while (open()) {
      const { done, value } = await reader.read();
      if (!open()) return UNAVAILABLE;
      if (done) {
        if (length !== null && size !== Number(length)) break;
        const decoder = new TextDecoder('utf-8', {
          fatal: true,
          ignoreBOM: true,
        });
        const parsed = parseBoundedUniqueJumiaJson(
          decoder.decode(buffer.subarray(0, size))
        );
        if (!open()) return UNAVAILABLE;
        if (!parsed) break;
        return { ...invalid, complete: true, body: parsed.body };
      }
      if (!(value instanceof Uint8Array) || value.byteLength > MAX_BYTES - size)
        break;
      buffer.set(value, size);
      size += value.byteLength;
    }
  } catch {
    // Stream errors and invalid UTF-8 never provide complete evidence.
  } finally {
    signal.removeEventListener('abort', cancel);
    cancel();
    reader.releaseLock();
  }
  return open() ? invalid : UNAVAILABLE;
}

/** Construct from an exact acknowledged reservation. The caller must honor
 * the durable adapter's one-shot gate before invoking this private port;
 * the local used bit cannot confer or replace that authority. */
export function makeJumiaCreateReadOnce(
  frame: JumiaCreateSettlementFrame,
  readUntil: number,
  credential: Credential
): JumiaCreateSettlementPorts['readOnce'] {
  const now = createJumiaDeadlineClock();
  const unavailable = async () => UNAVAILABLE;
  try {
    // Parsing produces a private copy. The exact read is rebuilt from that
    // copy, so no caller-owned references will be dereferenced at the wire.
    const work = createSettlementWorkSchema.parse(frame.work);
    const read = reservedRead(work);
    const { scope, accessToken, activeBusinessClientCodes, expiresAt } =
      credential;
    if (
      !read ||
      !isDeepStrictEqual(frame, { work, read }) ||
      !isDeepStrictEqual(scope, work.scope) ||
      ![work.generation, work.scope.grantRevision].every(
        (value) => value.trim() === value && BigInt(value) <= MAX_BIGINT
      ) ||
      !Array.isArray(activeBusinessClientCodes) ||
      activeBusinessClientCodes.length !== 1 ||
      activeBusinessClientCodes[0] !== work.scope.businessClientCode ||
      typeof accessToken !== 'string' ||
      accessToken.length > 8192 ||
      accessToken.trim() !== accessToken ||
      !/^[\w.~+/-]+=*$/u.test(accessToken) ||
      !Number.isSafeInteger(expiresAt) ||
      !Number.isSafeInteger(readUntil) ||
      readUntil > work.expiresAt
    )
      return unavailable;

    const bound = { work, read };
    const url = requestUrl(bound);
    const deadline = Math.min(readUntil, expiresAt, now() + MAX_READ_MS);
    let used = false;
    return async (candidate, parent) => {
      try {
        if (
          used ||
          !(parent instanceof AbortSignal) ||
          parent.aborted ||
          !isDeepStrictEqual(candidate, bound)
        )
          return UNAVAILABLE;
        const budget = deadline - now();
        if (budget <= 0) return UNAVAILABLE;

        const timeout = new AbortController();
        const signal = AbortSignal.any([parent, timeout.signal]);
        const open = () => !signal.aborted && now() < deadline;
        const interrupted = Promise.withResolvers<typeof UNAVAILABLE>();
        const stop = () => interrupted.resolve(UNAVAILABLE);
        signal.addEventListener('abort', stop, { once: true });
        const timer = setTimeout(() => timeout.abort(), Math.ceil(budget));
        try {
          if (!open() || used) return UNAVAILABLE;
          used = true;
          const response = sendJumiaSingleHttpsAttempt(url, {
            method: 'GET',
            redirect: 'error',
            cache: 'no-store',
            signal,
            headers: {
              authorization: `Bearer ${accessToken}`,
              accept: 'application/json',
              'cache-control': 'no-cache, no-store',
            },
          });
          const result = await Promise.race([
            response.then((value) => readResponse(value, url, signal, open)),
            interrupted.promise,
          ]);
          return open() ? result : UNAVAILABLE;
        } finally {
          clearTimeout(timer);
          signal.removeEventListener('abort', stop);
        }
      } catch {
        return UNAVAILABLE;
      }
    };
  } catch {
    return unavailable;
  }
}
