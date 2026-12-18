import { beforeEach, vi } from 'vitest';

const mock = vi.hoisted(() => ({
  auth: vi.fn(),
  client: vi.fn(),
  rpc: vi.fn(),
  sign: vi.fn(),
  retry: vi.fn(),
  signal: vi.fn(),
  execute: vi.fn(),
  wire: vi.fn(),
}));
vi.mock('@/env', () => ({
  getCronSecret: () => 'synthetic',
  getSupabaseAnonKey: () => 'synthetic',
  getSupabaseUrl: () => 'https://fixture.invalid',
}));
vi.mock('@/lib/cron-secret-auth', () => ({ hasValidCronSecret: mock.auth }));
vi.mock('@/lib/supabase/scoped', () => ({ createScopedClient: mock.client }));
vi.mock('@/lib/supabase/scoped-jwt', () => ({
  signScopedSupabaseJwt: mock.sign,
}));
vi.mock('./jumia-single-https-attempt', () => ({
  sendJumiaSingleHttpsAttempt: mock.wire,
}));
async function create() {
  const { createJumiaPreflightProofRpcPorts } = await import(
    './jumia-preflight-proof-rpc'
  );
  return createJumiaPreflightProofRpcPorts(new Headers());
}
async function ports() {
  const result = await create();
  if (!result) throw Error('Expected ports');
  return result;
}
const integrationId = '11111111-1111-4111-8111-111111111111';
const observationId = '22222222-2222-4222-8222-222222222222';
const batchId = '33333333-3333-4333-8333-333333333333';
const receiptId = '44444444-4444-4444-8444-444444444444';
const scope = {
  integrationId,
  merchantId: '55555555-5555-4555-8555-555555555555',
  authorizationId: '66666666-6666-4666-8666-666666666666',
  environment: 'staging',
  origin: 'https://vendor-api-staging.jumia.com',
  shopId: 'fixture-shop',
  businessClientCode: 'fixture-owner',
  countryCode: 'NG',
} as const;
const candidate = {
  ...scope,
  batchId,
  epochId: '77777777-7777-4777-8777-777777777777',
  requestFingerprint: 'a'.repeat(64),
  sourceDigest: 'b'.repeat(64),
};
const enrollment = {
  observationId,
  kind: 'enrollment',
  scope,
  openedAt: '2030-01-01T00:00:00.123456+00:00',
  expiresAt: '2030-01-01T00:00:30.123456+00:00',
  grantRevision: '8',
} as const;
const proof = {
  ...enrollment,
  kind: 'accepted-proof',
  scope: candidate,
} as const;
const receipt = { receiptId, batchId, environment: 'staging' } as const;
const stampWire = [
  'https://fixture.invalid/rest/v1/rpc/stamp_jumia_preflight_proof',
  { method: 'POST', body: JSON.stringify({ p_receipt_id: receiptId }) },
] as const;
const reply = (data: unknown) => ({ data, status: 200, error: null });
const budget = (controller = new AbortController()) => ({
  deadline: performance.now() + 30000,
  signal: controller.signal,
  isCurrent: vi.fn(() => true),
});

beforeEach(() => {
  vi.resetAllMocks();
  mock.auth.mockReturnValue(true);
  mock.sign.mockReturnValue('synthetic-token');
  mock.client.mockReturnValue({ rpc: mock.rpc });
  mock.rpc.mockReturnValue({ retry: mock.retry });
  mock.retry.mockReturnValue({ abortSignal: mock.signal });
  // biome-ignore lint/suspicious/noThenProperty: PostgREST builders are lazy thenables.
  mock.signal.mockReturnValue({ then: mock.execute });
  mock.execute.mockImplementation(async (resolve) => resolve(reply(null)));
});

export const proofRpcFixture = {
  integrationId,
  observationId,
  batchId,
  receiptId,
  candidate,
  enrollment,
  proof,
  receipt,
  stampWire,
  budget,
  reply,
  mock,
  create,
  ports,
};
