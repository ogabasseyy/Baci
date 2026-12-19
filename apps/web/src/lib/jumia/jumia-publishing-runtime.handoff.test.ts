import { Buffer } from 'node:buffer';
import { createHash } from 'node:crypto';
import { afterEach, expect, it, vi } from 'vitest';
import { jumiaAuthorizationCrypto } from './authorization-crypto';
import { id, NOW } from './jumia-create-prepare.test-fixtures';
import { SHOP } from './jumia-preflight-proof-observation.test-fixtures';
import { createJumiaPublishingRuntime } from './jumia-publishing-runtime';
import { publishingFixture } from './jumia-publishing-runtime.test-fixtures';
import { sendJumiaSingleHttpsAttempt } from './jumia-single-https-attempt';
import { runJumiaProtectedPreflight } from './run-jumia-protected-preflight';

vi.mock('./jumia-single-https-attempt', () => ({
  sendJumiaSingleHttpsAttempt: vi.fn(),
}));
vi.mock('@/env', () => ({
  getCronSecret: () => 'synthetic-cron',
  getJumiaAuthorizationEncryptionKey: () =>
    Buffer.alloc(32, 42).toString('base64'),
  getSupabaseAnonKey: () => 'synthetic-anon',
  getSupabaseUrl: () => 'https://fixture.invalid',
}));
vi.mock('@/lib/agentic/jwt-signing-material', () => ({
  getAgenticJwtSigningMaterial: () => ({
    type: 'legacy-secret',
    secret: 'synthetic-signing-key',
  }),
}));

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it.each([
  'paced',
  'POST refused',
  'GET refused',
] as const)('shares quota from protected proof and two absent SKUs to durable dispatch and exact readback: %s', async (scenario) => {
  const clock = vi.spyOn(Date, 'now').mockReturnValue(NOW);
  vi.stubGlobal(
    'fetch',
    vi.fn(() => {
      throw new Error('unexpected fetch');
    })
  );
  const h = publishingFixture('verified');
  const categories = h.selection.inputs.map((input) => input.mapping.category);
  expect(categories[0]).toEqual(categories[1]);
  const { scope, batchId, epochId } = h.selection;
  const {
    merchantId,
    integrationId,
    authorizationId,
    businessClientCode,
    shopId,
    environment,
    grantRevision,
  } = scope;
  const tokenExpiresAt = '2026-12-17T12:01:00+00:00';
  const deadline = '2026-12-17T12:00:05+00:00';
  h.ticket.openedAt = '2026-12-17T11:59:35+00:00';
  h.ticket.expiresAt = deadline;
  const clientId = 'synthetic-client';
  const clientKeyHash = createHash('sha256').update(clientId).digest('hex');
  const credentialCiphertext = jumiaAuthorizationCrypto.encrypt(
    {
      clientId,
      accessToken: 'synthetic-token',
      refreshToken: 'synthetic-refresh',
    },
    Buffer.alloc(32, 42).toString('base64'),
    `${merchantId}:${clientKeyHash}`
  );
  let stamped = false;
  const absent: string[] = [];
  const skus = ['SOURCE-1', 'SOURCE-2'];

  function rpc(name: string, body: string) {
    const args = JSON.parse(body);
    switch (name) {
      case 'read_jumia_preflight_proof_candidate':
        return h.ticket.scope;
      case 'begin_jumia_preflight_shops_observation':
        return args.p_target_id === batchId ? h.ticket : null;
      case 'read_jumia_preflight_scheduler_credential':
        return {
          credentialCiphertext,
          merchantId,
          clientKeyHash,
          tokenExpiresAt,
          scopeExpiresAt: deadline,
        };
      case 'reserve_jumia_request_slot':
        return { granted: h.takePreflightSlot() };
      case 'record_jumia_preflight_shops_observation':
        return h.selection.proofId;
      case 'stamp_jumia_preflight_proof':
        stamped = args.p_receipt_id === h.selection.proofId;
        return stamped;
      case 'claim_jumia_export_preflight':
        return stamped
          ? {
              merchantId,
              integrationId,
              authorizationId,
              batchId,
              itemId: id(90 + absent.length),
              environment,
              businessClientCode,
              claimToken: id(71 + absent.length),
              generation: 1,
              deadline,
              checkpoint: {
                scope: {
                  bindingId: integrationId,
                  shopId,
                  sellerSku: skus[absent.length],
                },
                pageCap: 32,
                successfulPages: 0,
                expectedCursor: null,
                tokenHistory: [],
              },
            }
          : null;
      case 'resolve_jumia_preflight_claim_scope':
        return { epochId, grantRevision, tokenExpiresAt };
      case 'finish_jumia_export_preflight':
        if (
          args.p_claim.batchId !== batchId ||
          args.p_transition.kind !== 'absent'
        )
          return false;
        absent.push(args.p_claim.checkpoint.scope.sellerSku);
        return true;
      default:
        throw new Error('unexpected RPC');
    }
  }

  const prefix = 'https://fixture.invalid/rest/v1/rpc/';
  vi.mocked(sendJumiaSingleHttpsAttempt).mockImplementation((url, init) =>
    url.startsWith(prefix)
      ? Promise.resolve(
          Response.json(rpc(url.slice(prefix.length), String(init.body)))
        )
      : h.wire(url, init)
  );
  const send = vi.fn((url: string) => {
    const response = url.endsWith('/shops')
      ? {
          shops: [
            {
              ...SHOP,
              id: shopId,
              businessClients: [
                { ...SHOP.businessClients[0], code: businessClientCode },
              ],
            },
          ],
        }
      : { products: [], nextToken: null, isLastPage: true };
    return Promise.resolve(
      Object.defineProperty(Response.json(response), 'url', { value: url })
    );
  });
  h.ports.protectedPreflight.mockImplementation(
    ({ mode, environment, signal }) =>
      runJumiaProtectedPreflight(
        {
          environment,
          headers: new Headers({ authorization: 'Bearer synthetic-cron' }),
          budget: { deadline: performance.now() + 3000, signal },
        },
        { mode, send }
      )
  );
  h.ports.loadVerifiedPreflight.mockImplementation(() =>
    Promise.resolve(
      stamped && skus.every((sku) => absent.includes(sku)) && !h.attempts.size
        ? h.verified
        : null
    )
  );
  const runtime = createJumiaPublishingRuntime(h.ports);
  const signal = new AbortController().signal;

  expect(await runtime.preflight('accepted-proof', signal)).toBe('stamped');
  clock.mockReturnValue(NOW + 100);
  expect(await runtime.preflight('page', signal)).toBe('applied');
  expect(await runtime.publish(signal)).toBe('held');
  expect(h.ports.acquireR4).not.toHaveBeenCalled();
  clock.mockReturnValue(NOW + 200);
  expect(await runtime.preflight('page', signal)).toBe('applied');
  expect(absent).toEqual(skus);
  expect(send).toHaveBeenCalledTimes(3);
  if (scenario === 'POST refused') {
    clock.mockReturnValue(NOW + 300);
    // A competing consumer spends the remaining fourth slot.
    expect(h.takePreflightSlot()).toBe(true);
    expect(await runtime.publish(signal)).toBe('held');
    expect(h.attempts.size).toBe(0);
    expect(h.events).not.toContain('POST');
    return;
  }
  // The single two-SKU POST spends the fourth slot.
  clock.mockReturnValue(NOW + 300);
  expect(await runtime.publish(signal)).toBe('recorded');
  expect(h.receipts).toHaveLength(1);
  expect(h.receipts[0].items.map((item) => item.sellerSku)).toEqual(skus);
  expect(h.events.filter((event) => event === 'POST')).toHaveLength(1);
  if (scenario === 'GET refused') {
    clock.mockReturnValue(NOW + 400);
    expect(await runtime.reconcile(signal)).toBe('held');
    expect(h.events).not.toContain('GET');
    expect(h.receipts[0].checkpoint).toMatchObject({ stage: 'feed', spent: 0 });
    return;
  }
  clock.mockReturnValue(NOW + 1600);
  expect(await runtime.reconcile(signal)).toBe('progressed');
  clock.mockReturnValue(NOW + 1700);
  expect(await runtime.reconcile(signal)).toBe('progressed');
  clock.mockReturnValue(NOW + 1800);
  expect(await runtime.reconcile(signal)).toBe('finished');
  expect(h.events.filter((event) => event === 'GET')).toHaveLength(3);
  expect(h.receipts[0].checkpoint).toMatchObject({
    stage: 'finished',
    rows: skus.map((sellerSku) => ({ kind: 'created', sellerSku })),
  });
});
