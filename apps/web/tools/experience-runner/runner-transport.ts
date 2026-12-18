import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import {
  DEFAULT_RUNNER_INPUT_LIMIT,
  experienceRunnerExecution,
  experienceRunnerReply,
  experienceRunnerRequest,
  resolveRunnerInputLimit,
  resolveRunnerOutputLimit,
  WORKER_BUILD_RUNNER_INPUT_LIMIT,
} from '../../src/schemas/experience-runner-transport';
import type { QualificationKind } from './local-oci-executor';
import {
  readBoundedRunnerText as boundedText,
  claimWorkerInputPreflight,
  formatWorkerInputPreflightHeader,
  matchesClaimedWorkerInput,
  type VerifiedWorkerInputPreflight,
} from './runner-worker-input-preflight';

export function runnerEndpoint(value: string): URL {
  const url = new URL(value);
  if (
    url.protocol !== 'https:' ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    url.pathname !== '/v1/execute' ||
    url.origin !== `https://${url.host}` ||
    !url.hostname.includes('.') ||
    url.hostname.endsWith('.localhost') ||
    /^[\d.]+$/.test(url.hostname) ||
    url.hostname.includes(':')
  )
    throw Error('INVALID_RUNNER_ENDPOINT');
  return url;
}

function signature(key: Uint8Array, audience: string, text: string): string {
  return createHmac('sha256', key).update(`${audience}\n${text}`).digest('hex');
}
function matches(
  key: Uint8Array,
  audience: string,
  text: string,
  actual: string | null
) {
  if (!actual || !/^[a-f0-9]{64}$/.test(actual)) return false;
  return timingSafeEqual(
    Buffer.from(signature(key, audience, text), 'hex'),
    Buffer.from(actual, 'hex')
  );
}
function validateConfig(key: Uint8Array, digest: string) {
  if (key.length < 32 || !/^[a-f0-9]{64}$/.test(digest))
    throw Error('INVALID_RUNNER_CONFIG');
}

/** Trusted control plane only. Payload is the existing public-data/source envelope;
 * caller credentials, signing keys and owner clients never enter the sandbox. */
export function createRunnerExecutor(config: {
  endpoint: string;
  key: Uint8Array;
  toolchainDigest: string;
  lane?: 'owner' | 'public-render';
  fetch?: typeof fetch;
  now?: () => number;
}) {
  const endpoint = runnerEndpoint(config.endpoint);
  const key = Uint8Array.from(config.key);
  validateConfig(key, config.toolchainDigest);
  const now = config.now ?? Date.now;
  return async (
    kind: QualificationKind,
    payload: unknown,
    signal?: AbortSignal
  ) => {
    if (config.lane === 'public-render' && kind !== 'prerender')
      throw Error('INVALID_PUBLIC_RUNNER_KIND');
    const request = experienceRunnerRequest.parse({
      version: 1,
      nonce: randomBytes(32).toString('hex'),
      // The runner accepts a 90-second future window; leave 30 seconds for skew.
      expiresAt: now() + 60000,
      toolchainDigest: config.toolchainDigest,
      lane: config.lane ?? 'owner',
      kind,
      payload,
    });
    const body = JSON.stringify(request);
    const bodyBytes = Buffer.byteLength(body);
    if (bodyBytes > resolveRunnerInputLimit(kind))
      throw Error('RUNNER_MESSAGE_BUDGET');
    const response = await (config.fetch ?? fetch)(endpoint, {
      method: 'POST',
      body,
      redirect: 'error',
      credentials: 'omit',
      cache: 'no-store',
      signal: AbortSignal.any([
        AbortSignal.timeout(75_000),
        ...(signal ? [signal] : []),
      ]),
      headers: {
        'Content-Type': 'application/json',
        'X-Baci-Runner-Signature': signature(key, 'request', body),
        ...(kind === 'storefront-worker-build' &&
        bodyBytes > DEFAULT_RUNNER_INPUT_LIMIT
          ? {
              'X-Baci-Runner-Worker-Input': formatWorkerInputPreflightHeader(
                key,
                request.nonce,
                request.expiresAt,
                config.toolchainDigest
              ),
            }
          : {}),
      },
    });
    if (response.status !== 200) {
      await response.body?.cancel();
      if (response.status === 429) throw Error('RUNNER_BUSY');
      throw Error('RUNNER_UNAVAILABLE');
    }
    const text = await boundedText(
      response.body,
      resolveRunnerOutputLimit(kind),
      kind === 'storefront-worker-build' ? 30000 : 10000
    );
    if (
      !matches(
        key,
        'response',
        text,
        response.headers.get('x-baci-runner-signature')
      )
    )
      throw Error('INVALID_RUNNER_RESPONSE');
    const result = experienceRunnerReply(request.nonce).parse(JSON.parse(text));
    return experienceRunnerExecution.parse(result.output);
  };
}

/** Ingress adapter: the injected executor MUST enforce the existing offline OCI
 * policy. No default executor, shell command, path or image is accepted over HTTP.
 * Single process replay ledger; replicas require independent keys or shared ledger. */
export function createRunnerHandler(config: {
  key: Uint8Array;
  toolchainDigest: string;
  execute: (kind: QualificationKind, payload: unknown) => Promise<unknown>;
  now?: () => number;
  maxActive?: 1 | 2;
}) {
  const key = Uint8Array.from(config.key);
  validateConfig(key, config.toolchainDigest);
  const now = config.now ?? Date.now;
  const consumed = new Map<string, { expiry: number; lane: string }>();
  const laneCounts = new Map<string, number>();
  let active = 0;
  let publicActive = 0;
  let readers = 0;
  let largeReaders = 0;
  const purgeExpired = (time: number) => {
    for (const [nonce, entry] of consumed) {
      if (entry.expiry <= time) {
        consumed.delete(nonce);
        laneCounts.set(entry.lane, (laneCounts.get(entry.lane) ?? 1) - 1);
      }
    }
  };
  return async (request: Request): Promise<Response> => {
    const headers = {
      'Cache-Control': 'no-store',
      'Content-Type': 'application/json',
      'X-Content-Type-Options': 'nosniff',
    };
    const rejectUnread = (status: number) => {
      void request.body?.cancel().catch(() => undefined);
      return new Response('{}', { status, headers });
    };
    if (
      request.method !== 'POST' ||
      new URL(request.url).pathname !== '/v1/execute'
    )
      return rejectUnread(404);
    if (readers >= 4) return rejectUnread(429);
    let verifiedPreflight: VerifiedWorkerInputPreflight | null = null;
    const rawWorkerInput = request.headers.get('x-baci-runner-worker-input');
    if (rawWorkerInput !== null) {
      const preTime = now();
      purgeExpired(preTime);
      const claimed = claimWorkerInputPreflight({
        rawHeader: rawWorkerInput,
        key,
        toolchainDigest: config.toolchainDigest,
        time: preTime,
        largeReaders,
        consumed,
        laneCounts,
      });
      if (!claimed.ok) return rejectUnread(claimed.status);
      verifiedPreflight = claimed.preflight;
    }
    readers++;
    if (verifiedPreflight) largeReaders++;
    let reading = true;
    let largeReading = Boolean(verifiedPreflight);
    let dispatched = false;
    let publicDispatch = false;
    try {
      const text = await boundedText(
        request.body,
        verifiedPreflight
          ? WORKER_BUILD_RUNNER_INPUT_LIMIT
          : DEFAULT_RUNNER_INPUT_LIMIT,
        verifiedPreflight ? 30000 : 10000
      );
      readers--;
      reading = false;
      if (largeReading) {
        largeReaders--;
        largeReading = false;
      }
      if (
        !matches(
          key,
          'request',
          text,
          request.headers.get('x-baci-runner-signature')
        )
      )
        return new Response('{}', { status: 401, headers });
      const input = experienceRunnerRequest.parse(JSON.parse(text));
      if (Buffer.byteLength(text) > resolveRunnerInputLimit(input.kind))
        return new Response('{}', { status: 400, headers });
      if (
        (input.lane === 'public-render' && input.kind !== 'prerender') ||
        !matchesClaimedWorkerInput(
          verifiedPreflight,
          input,
          config.toolchainDigest
        )
      )
        return new Response('{}', { status: 403, headers });
      const time = now();
      purgeExpired(time);
      if (
        input.expiresAt <= time ||
        input.expiresAt > time + 90000 ||
        input.toolchainDigest !== config.toolchainDigest ||
        (!verifiedPreflight && consumed.has(input.nonce))
      )
        return new Response('{}', { status: 409, headers });
      // Reserve independent bounded replay capacity for each signed lane.
      // Never evict unexpired nonces to admit traffic: that would permit replay.
      if (!verifiedPreflight && (laneCounts.get(input.lane) ?? 0) >= 4096)
        return new Response('{}', { status: 429, headers });
      if (
        active >= (config.maxActive ?? 2) ||
        (input.lane === 'public-render' && publicActive >= 1)
      )
        return new Response('{}', { status: 429, headers });
      active++;
      dispatched = true;
      publicDispatch = input.lane === 'public-render';
      if (publicDispatch) publicActive++;
      if (!verifiedPreflight) {
        consumed.set(input.nonce, {
          expiry: input.expiresAt,
          lane: input.lane,
        });
        laneCounts.set(input.lane, (laneCounts.get(input.lane) ?? 0) + 1);
      }
      const output = await config.execute(input.kind, input.payload);
      const body = JSON.stringify({ nonce: input.nonce, output });
      if (Buffer.byteLength(body) > resolveRunnerOutputLimit(input.kind))
        throw Error('RUNNER_MESSAGE_BUDGET');
      return new Response(body, {
        headers: {
          ...headers,
          'X-Baci-Runner-Signature': signature(key, 'response', body),
        },
      });
    } catch {
      return new Response('{}', { status: 400, headers });
    } finally {
      if (reading) readers--;
      if (largeReading) largeReaders--;
      if (dispatched) active--;
      if (publicDispatch) publicActive--;
    }
  };
}
