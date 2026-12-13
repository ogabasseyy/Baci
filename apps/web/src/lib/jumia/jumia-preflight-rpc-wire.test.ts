import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createJumiaPreflightProofRpcPorts } from './jumia-preflight-proof-rpc';
import { createJumiaPreflightSchedulerClient } from './jumia-preflight-scheduler-client';

const wire = vi.hoisted(() =>
  vi.fn<(url: string, init: RequestInit) => Promise<Response>>()
);
vi.mock('@/env', () => ({
  getCronSecret: () => 'synthetic-cron',
  getSupabaseAnonKey: () => 'synthetic-anon',
  getSupabaseUrl: () => 'https://fixture.invalid/supabase',
}));
vi.mock('@/lib/agentic/jwt-signing-material', () => ({
  getAgenticJwtSigningMaterial: () => ({
    type: 'legacy-secret',
    secret: 'synthetic-key',
  }),
}));
vi.mock('./jumia-single-https-attempt', () => ({
  sendJumiaSingleHttpsAttempt: wire,
}));

const retryCapable = vi.fn<typeof fetch>();
const headers = new Headers({ authorization: 'Bearer synthetic-cron' });
const base = 'https://fixture.invalid/supabase/rest/v1/rpc/';
const id = '11111111-1111-4111-8111-111111111111';
const observationId = '22222222-2222-4222-8222-222222222222';
const claim = {
  merchantId: id,
  integrationId: id,
  authorizationId: id,
  batchId: id,
  itemId: id,
  environment: 'staging',
  businessClientCode: 'NG',
  claimToken: id,
  generation: 2,
  deadline: '2030-01-01T00:01:00.123456+00:00',
  checkpoint: {
    scope: { bindingId: id, shopId: 'fixture-shop', sellerSku: 'sku +/%' },
    pageCap: 32,
    successfulPages: 0,
    expectedCursor: null,
    tokenHistory: [],
  },
};
const ticket = {
  kind: 'enrollment',
  observationId,
  grantRevision: '1',
  openedAt: '2030-01-01T00:00:00+00:00',
  expiresAt: '2030-01-01T00:00:30+00:00',
  scope: {
    merchantId: id,
    integrationId: id,
    authorizationId: id,
    environment: 'staging',
    origin: 'https://vendor-api-staging.jumia.com',
    businessClientCode: 'NG',
    shopId: 'fixture-shop',
    countryCode: 'NG',
  },
} as const;
const misdirected = () =>
  new Response('synthetic upstream detail', { status: 421 });
const budget = () => ({
  deadline: performance.now() + 1000,
  signal: new AbortController().signal,
  isCurrent: () => true,
});

beforeEach(() => {
  wire.mockReset();
  retryCapable.mockReset().mockImplementation(async () => Response.json(null));
  vi.stubGlobal('fetch', retryCapable);
});
afterEach(() => vi.unstubAllGlobals());

function expectRpc(index: number, rpc: string, body: unknown) {
  const [url, init] = wire.mock.calls[index] ?? [];
  expect(url).toBe(`${base}${rpc}`);
  expect(init).toMatchObject({
    method: 'POST',
    redirect: 'error',
    cache: 'no-store',
    signal: expect.any(AbortSignal),
  });
  expect(JSON.parse(String(init?.body))).toEqual(body);
  expect(new Headers(init?.headers).get('authorization')).toMatch(
    /^Bearer \S+$/
  );
}

it('treats each proof HTTP 421 as an unknown acknowledgement after one exact POST', async () => {
  const reader = createJumiaPreflightProofRpcPorts(headers);
  if (!reader) throw new Error('Expected authorized proof reader');
  wire.mockImplementation(async () => misdirected());
  expect(
    await reader.readAnchoredCandidate('staging', budget())
  ).toBeUndefined();
  expect(
    await reader.beginObservation(
      'staging',
      { kind: 'enrollment', integrationId: id },
      budget()
    )
  ).toBeUndefined();
  expect(await reader.recordObservation(ticket, budget())).toBeUndefined();
  expect(
    await reader.stampReceipt(
      { receiptId: id, batchId: id, environment: 'staging' },
      budget()
    )
  ).toBeUndefined();
  expect(wire).toHaveBeenCalledTimes(4);
  expect(retryCapable).not.toHaveBeenCalled();
  expectRpc(0, 'read_jumia_preflight_proof_candidate', {
    p_environment: 'staging',
  });
  expectRpc(1, 'begin_jumia_preflight_shops_observation', {
    p_environment: 'staging',
    p_target_id: id,
  });
  expectRpc(2, 'record_jumia_preflight_shops_observation', {
    p_observation_id: observationId,
  });
  expectRpc(3, 'stamp_jumia_preflight_proof', { p_receipt_id: id });
});

it('does not classify worker claim HTTP 421 or empty HTTP 200 as confirmed idle', async () => {
  const worker = createJumiaPreflightSchedulerClient(headers);
  wire
    .mockResolvedValueOnce(misdirected())
    .mockResolvedValueOnce(new Response())
    .mockResolvedValueOnce(Response.json(null));
  expect(await worker?.claim('staging')).toEqual({ kind: 'unavailable' });
  expect(await worker?.claim('staging')).toEqual({ kind: 'unavailable' });
  expect(await worker?.claim('staging')).toEqual({ kind: 'idle' });
  expectRpc(0, 'claim_jumia_export_preflight', { p_environment: 'staging' });
  expectRpc(1, 'claim_jumia_export_preflight', { p_environment: 'staging' });
  expectRpc(2, 'claim_jumia_export_preflight', { p_environment: 'staging' });
  expect(wire).toHaveBeenCalledTimes(3);
  expect(retryCapable).not.toHaveBeenCalled();
});

it('rejects worker cursor overflow before it can become a valid initial checkpoint null', async () => {
  const malformed = JSON.stringify(claim).replace(
    '"expectedCursor":null',
    '"expectedCursor":1e400'
  );
  wire.mockResolvedValueOnce(new Response(malformed));
  expect(
    await createJumiaPreflightSchedulerClient(headers)?.claim('staging')
  ).toEqual({
    kind: 'unavailable',
  });
  expect(wire).toHaveBeenCalledTimes(1);
});

it('uses exact worker CAS scope/finish over the no-gate wire and never retries a 421 finish', async () => {
  const worker = createJumiaPreflightSchedulerClient(headers);
  wire
    .mockResolvedValueOnce(Response.json(claim))
    .mockResolvedValueOnce(misdirected())
    .mockResolvedValueOnce(misdirected());
  retryCapable.mockResolvedValueOnce(Response.json(claim));
  const work = await worker?.claim('staging');
  if (work?.kind !== 'claimed')
    throw new Error('Expected exact synthetic claim');
  const transition = { kind: 'blocked' } as const;
  expect(await work.resolveScope()).toBeNull();
  expect(await work.resolveScope()).toBeNull();
  expect(await work.finish(transition)).toBe('indeterminate');
  expect(await work.finish(transition)).toBe('used');
  expect(wire).toHaveBeenCalledTimes(3);
  expect(retryCapable).not.toHaveBeenCalled();
  expectRpc(1, 'resolve_jumia_preflight_claim_scope', { p_claim: claim });
  expectRpc(2, 'finish_jumia_export_preflight', {
    p_claim: claim,
    p_transition: transition,
  });
});

it.each([
  'caller gate',
  'monotonic deadline',
])('does not apply finish when %s closes during the SDK response-text handoff', async (fence) => {
  const worker = createJumiaPreflightSchedulerClient(headers);
  wire
    .mockResolvedValueOnce(Response.json(claim))
    .mockResolvedValueOnce(Response.json(true));
  const work = await worker?.claim('staging');
  if (work?.kind !== 'claimed')
    throw new Error('Expected exact synthetic claim');
  const caller = new AbortController();
  const transition = { kind: 'blocked' } as const;
  let live = true;
  let now = 100;
  const clock = vi.spyOn(performance, 'now').mockImplementation(() => now);
  const original = Response.prototype.text;
  const text = vi
    .spyOn(Response.prototype, 'text')
    .mockImplementationOnce(async function (this: Response) {
      const result = await original.call(this);
      if (fence === 'caller gate') live = false;
      else now += 5001;
      return result;
    });
  try {
    const result = await work.finish(transition, caller.signal, () => live);
    expect(text).toHaveBeenCalledTimes(1);
    const finishSignal = wire.mock.calls[1]?.[1].signal;
    expect(finishSignal?.aborted).toBe(false);
    expect(result).toBe('indeterminate');
    expect(await work.finish(transition)).toBe('used');
    expect(wire).toHaveBeenCalledTimes(2);
  } finally {
    text.mockRestore();
    clock.mockRestore();
  }
});
