import { createHmac, timingSafeEqual } from 'node:crypto';

export interface VerifiedWorkerInputPreflight {
  nonce: string;
  expiresAt: number;
}

export async function readBoundedRunnerText(
  body: ReadableStream<Uint8Array> | null,
  limit: number,
  timeoutMs = 10000
): Promise<string> {
  if (!body) throw Error('INVALID_RUNNER_MESSAGE');
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let length = 0;
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    void reader.cancel().catch(() => undefined);
  }, timeoutMs);
  try {
    for (;;) {
      const part = await reader.read();
      if (timedOut) throw Error('RUNNER_MESSAGE_TIMEOUT');
      if (part.done) break;
      length += part.value.byteLength;
      if (length > limit) throw Error('RUNNER_MESSAGE_BUDGET');
      chunks.push(part.value);
    }
  } catch (error) {
    await reader.cancel().catch(() => undefined);
    throw error;
  } finally {
    clearTimeout(timer);
    reader.releaseLock();
  }
  return Buffer.concat(chunks).toString('utf8');
}

function preflightSignature(
  key: Uint8Array,
  nonce: string,
  expiresAt: number | string,
  toolchainDigest: string
): string {
  return createHmac('sha256', key)
    .update(`worker-input\n${nonce}:${expiresAt}:${toolchainDigest}`)
    .digest('hex');
}

export function formatWorkerInputPreflightHeader(
  key: Uint8Array,
  nonce: string,
  expiresAt: number,
  toolchainDigest: string
): string {
  return `${nonce}:${expiresAt}:${preflightSignature(key, nonce, expiresAt, toolchainDigest)}`;
}

export function claimWorkerInputPreflight(options: {
  rawHeader: string;
  key: Uint8Array;
  toolchainDigest: string;
  time: number;
  largeReaders: number;
  consumed: Map<string, { expiry: number; lane: string }>;
  laneCounts: Map<string, number>;
}):
  | { ok: true; preflight: VerifiedWorkerInputPreflight }
  | { ok: false; status: 401 | 409 | 429 } {
  const match = /^([a-f0-9]{64}):([1-9]\d{0,15}):([a-f0-9]{64})$/.exec(
    options.rawHeader
  );
  if (!match) return { ok: false, status: 401 };
  const [, preNonce = '', preExpRaw = '', preSig = ''] = match;
  const expected = preflightSignature(
    options.key,
    preNonce,
    preExpRaw,
    options.toolchainDigest
  );
  if (
    !timingSafeEqual(Buffer.from(expected, 'hex'), Buffer.from(preSig, 'hex'))
  ) {
    return { ok: false, status: 401 };
  }
  const preExp = Number(preExpRaw);
  if (
    !Number.isSafeInteger(preExp) ||
    preExp <= options.time ||
    preExp > options.time + 90000 ||
    options.consumed.has(preNonce)
  ) {
    return { ok: false, status: 409 };
  }
  if (
    (options.laneCounts.get('owner') ?? 0) >= 4096 ||
    options.largeReaders >= 2
  ) {
    return { ok: false, status: 429 };
  }
  options.consumed.set(preNonce, { expiry: preExp, lane: 'owner' });
  options.laneCounts.set('owner', (options.laneCounts.get('owner') ?? 0) + 1);
  return { ok: true, preflight: { nonce: preNonce, expiresAt: preExp } };
}

export function matchesClaimedWorkerInput(
  preflight: VerifiedWorkerInputPreflight | null,
  input: {
    kind: string;
    lane: string;
    nonce: string;
    expiresAt: number;
    toolchainDigest: string;
  },
  expectedToolchainDigest: string
): boolean {
  if (!preflight) return true;
  return (
    input.kind === 'storefront-worker-build' &&
    input.lane === 'owner' &&
    input.nonce === preflight.nonce &&
    input.expiresAt === preflight.expiresAt &&
    input.toolchainDigest === expectedToolchainDigest
  );
}
