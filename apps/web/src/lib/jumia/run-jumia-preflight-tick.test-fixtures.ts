import { afterEach, beforeEach, vi } from 'vitest';
import { createJumiaPreflightLookupTransport } from './jumia-preflight-lookup-transport';
import { createJumiaPreflightSchedulerClient } from './jumia-preflight-scheduler-client';
import { runJumiaPreflightTick } from './run-jumia-preflight-tick';

const rpc = vi.hoisted(() => vi.fn());
const sign = vi.hoisted(() => vi.fn());
const send = vi.fn();
const retry = vi.fn();
const scopeSend = vi.fn();
const scopeRetry = vi.fn();
vi.mock('@/env', () => ({
  getCronSecret: () => 'synthetic',
  getSupabaseUrl: () => 'https://synthetic.invalid',
}));
vi.mock('@/lib/supabase/scoped', () => ({
  createScopedClient: () => ({ rpc }),
}));
vi.mock('@/lib/supabase/scoped-jwt', () => ({
  signScopedSupabaseJwt: sign,
}));

// Load the real implementations behind these shared, hoisted mocks.
const runTick = runJumiaPreflightTick;
const createLookupTransport = createJumiaPreflightLookupTransport;
const createScheduler = createJumiaPreflightSchedulerClient;

const id = '11111111-1111-4111-8111-111111111111';
const merchantId = '22222222-2222-4222-8222-222222222222';
const authorizationId = '33333333-3333-4333-8333-333333333333';
const epoch = Date.UTC(2030, 0, 1);
const claim = {
  merchantId,
  integrationId: id,
  authorizationId,
  batchId: id,
  itemId: id,
  environment: 'staging',
  businessClientCode: 'NG',
  claimToken: id,
  generation: 2,
  deadline: '2030-01-01T00:01:00.000001+00:00',
  checkpoint: {
    scope: { bindingId: id, shopId: ' exact shop ', sellerSku: ' SKU/ + ' },
    pageCap: 32,
    successfulPages: 1,
    expectedCursor: ' cursor +/% ',
    tokenHistory: [' cursor +/% '],
  },
};
const terminal = { products: [], isLastPage: true, nextToken: null };
const continuing = { products: [], isLastPage: false, nextToken: ' next ' };
const reply = (data: unknown) => ({ data, error: null, status: 200 });
const claimCall = [
  'claim_jumia_export_preflight',
  { p_environment: 'staging' },
];
const verifiedScope = {
  epochId: '44444444-4444-4444-8444-444444444444',
  grantRevision: '9007199254740993',
  tokenExpiresAt: '2030-01-01T00:05:00.123456+00:00',
};
const scopeCallFor = (snapshot: object) => [
  'resolve_jumia_preflight_claim_scope',
  { p_claim: snapshot },
];
const scopeCall = scopeCallFor(claim);
const finishCall = (transition: object) => [
  'finish_jumia_export_preflight',
  { p_claim: claim, p_transition: transition },
];
const quotaCall = ['reserve_jumia_request_slot'];
type PreparePage = Parameters<typeof runJumiaPreflightTick>[0]['preparePage'];
type Prepared = Extract<Awaited<ReturnType<PreparePage>>, { kind: 'prepared' }>;
const preparePage = vi.fn<PreparePage>();
const sendPage = vi.fn<Prepared['send']>();
beforeEach(() => {
  vi.resetAllMocks();
  vi.useFakeTimers({
    toFake: ['Date', 'performance', 'setTimeout', 'clearTimeout'],
  });
  vi.setSystemTime(epoch);
  sign.mockReturnValue('synthetic');
  rpc.mockImplementation((name) => ({
    retry: name === 'resolve_jumia_preflight_claim_scope' ? scopeRetry : retry,
  }));
  retry.mockReturnValue({ abortSignal: send });
  scopeRetry.mockReturnValue({ abortSignal: scopeSend });
  scopeSend.mockResolvedValue(reply(verifiedScope));
  send
    .mockResolvedValueOnce(reply(claim))
    .mockResolvedValueOnce(reply({ granted: true }))
    .mockResolvedValueOnce(reply(true));
  preparePage.mockImplementation(async (request) => ({
    kind: 'prepared',
    request,
    send: sendPage,
  }));
  sendPage.mockImplementation(async (admit) =>
    admit()
      ? { kind: 'success', body: continuing }
      : { kind: 'temporary-failure', phase: 'not-sent', reason: 'admission' }
  );
});
afterEach(() => vi.useRealTimers());

function setup() {
  const controller = new AbortController();
  const input = {
    headers: new Headers({ authorization: 'Bearer synthetic' }),
    environment: 'staging' as const,
    budget: { deadline: performance.now() + 2_000, signal: controller.signal },
    preparePage,
  };
  return { input, controller };
}

export {
  authorizationId,
  claim,
  claimCall,
  continuing,
  createLookupTransport as createJumiaPreflightLookupTransport,
  createScheduler as createJumiaPreflightSchedulerClient,
  epoch,
  finishCall,
  id,
  merchantId,
  preparePage,
  quotaCall,
  reply,
  retry,
  rpc,
  runTick as runJumiaPreflightTick,
  scopeCall,
  scopeCallFor,
  scopeRetry,
  scopeSend,
  send,
  sendPage,
  setup,
  sign,
  terminal,
  verifiedScope,
};
