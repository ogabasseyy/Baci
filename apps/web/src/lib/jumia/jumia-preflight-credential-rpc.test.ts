import { Buffer } from 'node:buffer';
import { createHmac } from 'node:crypto';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { jumiaAuthorizationCrypto } from './authorization-crypto';
import { createJumiaPreflightCredentialRpc as create } from './jumia-preflight-credential-rpc';

const config = vi.hoisted(() => ({
  cronSecret: vi.fn(() => 'fixture-cron-secret'),
  signingSecret: 'fixture-signing-key',
  wire: vi.fn<(url: string, init: RequestInit) => Promise<Response>>(),
}));
vi.mock('@/env', () => ({
  getCronSecret: config.cronSecret,
  getSupabaseAnonKey: () => 'fixture-anon-key',
  getSupabaseUrl: () => 'https://fixture.invalid',
}));
vi.mock('@/lib/agentic/jwt-signing-material', () => ({
  getAgenticJwtSigningMaterial: () => ({
    type: 'legacy-secret',
    secret: config.signingSecret,
  }),
}));
vi.mock('./jumia-single-https-attempt', () => ({
  sendJumiaSingleHttpsAttempt: config.wire,
}));

const headers = new Headers({ authorization: 'Bearer fixture-cron-secret' });
const observationId = 'abcdefab-0000-4000-8000-000000000001';
const merchantId = 'abcdefab-0000-4000-8000-000000000002';
const integrationId = 'abcdefab-0000-4000-8000-000000000003';
const authorizationId = 'abcdefab-0000-4000-8000-000000000004';
const grantRevision = '9007199254740993';
const ticket = {
  observationId,
  kind: 'enrollment',
  openedAt: '2030-01-01T00:00:00.123456+00:00',
  expiresAt: '2030-01-01T00:00:30.123456+00:00',
  grantRevision,
  scope: {
    merchantId,
    integrationId,
    authorizationId,
    environment: 'staging',
    origin: 'https://vendor-api-staging.jumia.com',
    shopId: 'shop',
    businessClientCode: 'NG',
    countryCode: 'NG',
  },
} as const;
const claim = {
  merchantId,
  integrationId,
  authorizationId,
  batchId: 'abcdefab-0000-4000-8000-000000000005',
  itemId: 'abcdefab-0000-4000-8000-000000000006',
  environment: 'production',
  businessClientCode: 'NG',
  claimToken: 'abcdefab-0000-4000-8000-000000000007',
  generation: 2,
  deadline: '2030-01-01T00:00:22.123456+00:00',
  checkpoint: {
    scope: {
      bindingId: 'abcdefab-0000-4000-8000-000000000008',
      shopId: 'shop',
      sellerSku: ' exact sku ',
    },
    pageCap: 32,
    successfulPages: 1,
    expectedCursor: ' a +/% ',
    tokenHistory: [' a +/% '],
  },
} as const;
const scope = {
  epochId: 'abcdefab-0000-4000-8000-000000000009',
  grantRevision,
  tokenExpiresAt: '2030-01-01T00:15:00.123456+00:00',
};
const clientKeyHash = 'a'.repeat(64);
const envelope = {
  credentialCiphertext: jumiaAuthorizationCrypto.encrypt(
    {
      clientId: 'synthetic-client',
      refreshToken: 'synthetic-refresh',
      accessToken: 'synthetic-access',
    },
    Buffer.alloc(32, 89).toString('base64'),
    jumiaAuthorizationCrypto.buildAuthorizationContext(
      merchantId,
      clientKeyHash
    )
  ),
  merchantId,
  clientKeyHash,
  tokenExpiresAt: scope.tokenExpiresAt,
  scopeExpiresAt: '2030-01-01T00:00:20.123456+00:00',
};
const observationEnvelope = { ...envelope, scopeExpiresAt: ticket.expiresAt };
const { wire } = config;
const retryCapableFetch = vi.fn(async () => Response.json(envelope));
function reader() {
  const ports = create(headers);
  if (!ports) throw new Error('Expected a reader for authenticated cron');
  return ports;
}
function fence(controller = new AbortController(), duration = 1500) {
  return {
    deadline: performance.now() + duration,
    signal: controller.signal,
    isCurrent: () => true,
  };
}
function readWire(index: number) {
  const [url, init] = wire.mock.calls[index] ?? [];
  expect(String(url)).toBe(
    'https://fixture.invalid/rest/v1/rpc/read_jumia_preflight_scheduler_credential'
  );
  expect(init?.method).toBe('POST');
  expect(init?.redirect).toBe('error');
  expect(init?.cache).toBe('no-store');
  const outgoing = new Headers(init?.headers);
  expect(outgoing.get('apikey')).toBe('fixture-anon-key');
  const [header, payload, signature] =
    outgoing.get('authorization')?.slice(7).split('.') ?? [];
  if (!header || !payload) throw new Error('Expected a scoped JWT');
  expect(signature).toBe(
    createHmac('sha256', config.signingSecret)
      .update(`${header}.${payload}`)
      .digest('base64url')
  );
  return {
    claims: JSON.parse(Buffer.from(payload, 'base64url').toString()),
    arguments: JSON.parse(String(init?.body)),
  };
}

beforeEach(() => {
  config.cronSecret.mockReset().mockReturnValue('fixture-cron-secret');
  wire.mockReset().mockImplementation(async () => Response.json(envelope));
  vi.stubGlobal('fetch', retryCapableFetch.mockClear());
  vi.useFakeTimers({
    toFake: ['Date', 'performance', 'setTimeout', 'clearTimeout'],
  });
  vi.setSystemTime(new Date('2030-01-01T00:00:01.000Z'));
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
it('only opens the exact reader ports for established cron authentication', () => {
  expect(create(new Headers())).toBeNull();
  expect(create(new Headers({ 'x-cron-secret': 'wrong' }))).toBeNull();
  config.cronSecret.mockReturnValue('');
  expect(create(headers)).toBeNull();
});
it('sends a signed observation target and a separately signed exact claim', async () => {
  const ports = reader();
  wire.mockResolvedValueOnce(Response.json(observationEnvelope));
  expect(await ports.readObservation(ticket, fence())).toEqual(
    observationEnvelope
  );
  expect(await ports.readClaim(claim, scope, fence())).toEqual(envelope);
  expect(wire).toHaveBeenCalledTimes(2);
  const observation = readWire(0);
  const work = readWire(1);
  const fixed = {
    aud: 'jumia-preflight-credential',
    role: 'jumia_preflight_credential_reader',
    iat: 1893456001,
    exp: 1893456016,
    jti: expect.stringMatching(
      /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/
    ),
    jumia_credential_read_grant_revision: '9007199254740993',
  };
  expect(observation.claims).toEqual({
    ...fixed,
    jumia_credential_read_context: 'observation',
    jumia_credential_read_environment: 'staging',
    jumia_credential_read_target: observationId,
  });
  expect(observation.arguments).toEqual({
    p_observation_id: observationId,
    p_claim: null,
  });
  expect(work.claims).toEqual({
    ...fixed,
    jumia_credential_read_context: 'claim',
    jumia_credential_read_environment: 'production',
    jumia_credential_read_target: claim.claimToken,
    jumia_credential_read_epoch: scope.epochId,
  });
  expect(work.arguments).toEqual({ p_observation_id: null, p_claim: claim });
  expect(work.claims.jti).not.toBe(observation.claims.jti);
});

it('rejects noncanonical, inconsistent, expired, or not-yet-live scope before dispatch', async () => {
  const ports = reader();
  expect(
    await ports.readObservation(
      { ...ticket, observationId: observationId.toUpperCase() },
      fence()
    )
  ).toBeNull();
  const future = {
    ...ticket,
    openedAt: '2030-01-01T00:00:01.000001+00:00',
    expiresAt: '2030-01-01T00:00:31.000001+00:00',
  };
  expect(await ports.readObservation(future, fence())).toBeNull();
  for (const change of [
    { grantRevision: '9223372036854775808' },
    { tokenExpiresAt: '2030-01-01T00:00:01+00:00' },
  ]) {
    expect(
      await ports.readClaim(claim, { ...scope, ...change }, fence())
    ).toBeNull();
  }
  vi.setSystemTime(new Date('2030-01-01T00:01:00Z'));
  expect(await ports.readObservation(ticket, fence())).toBeNull();
  expect(await ports.readClaim(claim, scope, fence())).toBeNull();
  expect(wire).not.toHaveBeenCalled();
});
it('checks the active fence again before SDK dispatch and before returning the envelope', async () => {
  const ports = reader();
  let current = true;
  const budget = { ...fence(), isCurrent: () => current };
  const pending = ports.readObservation(ticket, budget);
  current = false;
  expect(await pending).toBeNull();
  expect(wire).not.toHaveBeenCalled();
  current = true;
  wire.mockImplementationOnce(async () => {
    current = false;
    return Response.json(observationEnvelope);
  });
  expect(await ports.readObservation(ticket, budget)).toBeNull();
});
it.each([
  'caller abort',
  'deadline',
])('closes an unresponsive wire on %s', async (kind) => {
  const started = Promise.withResolvers<RequestInit['signal']>();
  wire.mockImplementationOnce(async (_, { signal }) => {
    started.resolve(signal);
    return new Promise(() => undefined);
  });
  const controller = new AbortController();
  const pending = reader().readObservation(ticket, fence(controller, 10));
  const signal = await started.promise;
  if (kind === 'deadline') await vi.advanceTimersByTimeAsync(10);
  else controller.abort();
  expect(await pending).toBeNull();
  expect(signal?.aborted).toBe(true);
  expect(wire).toHaveBeenCalledTimes(1);
});
it.each([
  302, 421, 503,
])('fails closed after one HTTP %s response without invoking retry-capable fetch', async (status) => {
  wire.mockResolvedValueOnce(new Response(null, { status }));
  expect(await reader().readObservation(ticket, fence())).toBeNull();
  expect(wire).toHaveBeenCalledTimes(1);
  expect(retryCapableFetch).not.toHaveBeenCalled();
});

it.each([
  null,
  { ...envelope, merchantId: authorizationId },
  { ...envelope, tokenExpiresAt: '2030-01-01T00:15:00.123457+00:00' },
  { ...envelope, scopeExpiresAt: '2030-01-01T00:00:22.123457+00:00' },
  { ...envelope, scopeExpiresAt: '2030-01-01T00:00:01+00:00' },
])('fails closed on SQL NULL or a nonmatching credential reply %#', async (value) => {
  wire.mockResolvedValueOnce(Response.json(value));
  expect(await reader().readClaim(claim, scope, fence())).toBeNull();
});
it('requires the exact observation expiry', async () => {
  expect(await reader().readObservation(ticket, fence())).toBeNull();
});
it.each([
  'scopeExpiresAt',
  'tokenExpiresAt',
] as const)('rejects %s elapsed on the original monotonic clock despite a wall-time rewind', async (field) => {
  const forClaim = field === 'scopeExpiresAt';
  const row = forClaim ? envelope : observationEnvelope;
  const wall = Date.parse('2030-01-01T00:00:01.010Z');
  wire.mockImplementationOnce(async () => {
    await vi.advanceTimersByTimeAsync(21);
    vi.setSystemTime(wall);
    return Response.json({
      ...row,
      [field]: '2030-01-01T00:00:01.020999+00:00',
    });
  });
  const ports = reader();
  const result = await (forClaim
    ? ports.readClaim(claim, scope, fence())
    : ports.readObservation(ticket, fence()));
  expect(performance.now()).toBe(21);
  expect(Date.now()).toBe(wall);
  expect(result).toBeNull();
});
