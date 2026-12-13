import { vi } from 'vitest';
import type { runJumiaPreflightProofObservation } from './jumia-preflight-proof-observation';

export const NOW = Date.parse('2026-12-03T09:00:01Z');
export const OBSERVATION = '94a752e5-9bca-419a-8edc-9dd85c46dc01';
export const INTEGRATION = '94a752e5-9bca-419a-8edc-9dd85c46dc02';
export const BATCH = '94a752e5-9bca-419a-8edc-9dd85c46dc03';
export const RESULT = '94a752e5-9bca-419a-8edc-9dd85c46dc04';
export const ORIGIN = 'https://vendor-api-staging.jumia.com';
const SCOPE = {
  merchantId: '94a752e5-9bca-419a-8edc-9dd85c46dc05',
  authorizationId: '94a752e5-9bca-419a-8edc-9dd85c46dc06',
  integrationId: INTEGRATION,
  environment: 'staging',
  origin: ORIGIN,
  shopId: 'Shop-42',
  businessClientCode: 'NG-Jumia',
  countryCode: 'NG',
} as const;
export const ENROLLMENT_TICKET = {
  observationId: OBSERVATION,
  kind: 'enrollment',
  scope: SCOPE,
  openedAt: '2026-12-03T09:00:00.123456+00:00',
  expiresAt: '2026-12-03T09:00:30.123456+00:00',
  grantRevision: '27',
} as const;
export const ACCEPTED_TICKET = {
  ...ENROLLMENT_TICKET,
  kind: 'accepted-proof',
  scope: {
    ...SCOPE,
    batchId: BATCH,
    epochId: '94a752e5-9bca-419a-8edc-9dd85c46dc07',
    requestFingerprint: 'ab'.repeat(32),
    sourceDigest: 'cd'.repeat(32),
  },
} as const;
export const SHOP = {
  id: 'Shop-42',
  name: 'Synthetic shop',
  email: 'shop@example.test',
  businessClients: [
    {
      code: 'NG-Jumia',
      name: 'Synthetic client',
      countryCode: 'NG',
      status: 'active',
      shortCode: 'JM',
    },
  ],
};

export function shopResponse(shops = [SHOP]) {
  return Object.defineProperty(new Response(JSON.stringify({ shops })), 'url', {
    value: `${ORIGIN}/shops`,
  });
}

export type Input = Parameters<typeof runJumiaPreflightProofObservation>[0];
type Ports = Parameters<typeof runJumiaPreflightProofObservation>[1];

export function scenario(
  kind: 'enrollment' | 'accepted-proof' = 'accepted-proof'
) {
  const clock = vi.spyOn(Date, 'now').mockReturnValue(NOW);
  const stop = new AbortController();
  const input: Input = {
    environment: 'staging',
    budget: { signal: stop.signal, deadline: performance.now() + 60_000 },
  };
  const target =
    kind === 'enrollment'
      ? ({ kind, integrationId: INTEGRATION } as const)
      : ({ kind, batchId: BATCH } as const);
  const ticket = kind === 'enrollment' ? ENROLLMENT_TICKET : ACCEPTED_TICKET;
  const consume = vi.fn(() => true);
  const observe = vi.fn(
    async (_budget: Input['budget'], admit: () => boolean) => admit()
  );
  const prepared = { observationId: OBSERVATION, grantRevision: '27', observe };
  const ports = {
    isEnabled: vi.fn<Ports['isEnabled']>(() => true),
    authenticateScheduler: vi.fn<Ports['authenticateScheduler']>(
      async () => true
    ),
    chooseTarget: vi.fn<Ports['chooseTarget']>(async () => target),
    beginObservation: vi.fn<Ports['beginObservation']>(async () => ticket),
    prepareObservation: vi.fn<Ports['prepareObservation']>(
      async () => prepared
    ),
    reserveObservation: vi.fn<Ports['reserveObservation']>(async () => ({
      consume,
    })),
    recordObservation: vi.fn<Ports['recordObservation']>(async () => RESULT),
    stampReceipt: vi.fn<Ports['stampReceipt']>(async () => true),
  } satisfies Ports;
  return {
    clock,
    stop,
    input,
    target,
    ticket,
    consume,
    observe,
    prepared,
    ports,
  };
}
