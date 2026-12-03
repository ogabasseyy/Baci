import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  ACCEPTED_TICKET,
  BATCH,
  ENROLLMENT_TICKET,
  INTEGRATION,
  NOW,
  OBSERVATION,
  ORIGIN,
  RESULT,
  SHOP,
  shopResponse,
} from './jumia-preflight-proof-observation.test-fixtures';
import { createJumiaPreflightShopsTransport } from './jumia-preflight-shops-transport';
import { runJumiaPreflightProofJob as run } from './run-jumia-preflight-proof-job';

type Dependencies = NonNullable<Parameters<typeof run>[1]>;
type Mode = Awaited<ReturnType<Dependencies['selectMode']>>;

const mock = vi.hoisted(() => ({
  cronSecret: vi.fn(() => 'synthetic-cron-secret'),
  sign: vi.fn((_claims: object) => 'synthetic-rpc-token'),
  client: vi.fn(),
  rpc: vi.fn(),
  reserve: vi.fn(),
  fetch: vi.fn(() => {
    throw new Error('Unexpected network request');
  }),
}));
vi.mock('@/env', () => ({
  getCronSecret: mock.cronSecret,
  getSupabaseUrl: () => 'https://synthetic.invalid',
}));
vi.mock('@/lib/supabase/scoped', () => ({ createScopedClient: mock.client }));
vi.mock('@/lib/supabase/scoped-jwt', () => ({
  signScopedSupabaseJwt: mock.sign,
}));
vi.mock('./jumia-quota-client', () => ({
  reserveJumiaRequestSlot: mock.reserve,
}));

const rpc = {
  read: 'read_jumia_preflight_proof_candidate',
  begin: 'begin_jumia_preflight_shops_observation',
  record: 'record_jumia_preflight_shops_observation',
  stamp: 'stamp_jumia_preflight_proof',
};
const accepted = { kind: 'accepted-proof' } as const;
const enrollment = { kind: 'enrollment', integrationId: INTEGRATION } as const;
const beforeAdmit = ['select', rpc.read, rpc.begin, 'prepare', 'reserve'];

function scenario(mode: Mode = accepted) {
  const stop = new AbortController();
  const headers = new Headers({
    authorization: 'Bearer synthetic-cron-secret',
    'x-jumia-environment': 'production',
    'x-jumia-target': 'untrusted-target',
  });
  const input = {
    headers,
    environment: 'staging',
    budget: { deadline: performance.now() + 60_000, signal: stop.signal },
  } as const;
  const ticket =
    mode?.kind === 'enrollment' ? ENROLLMENT_TICKET : ACCEPTED_TICKET;
  const replies: Record<string, unknown> = {
    [rpc.read]: ACCEPTED_TICKET.scope,
    [rpc.begin]: ticket,
    [rpc.record]: RESULT,
    [rpc.stamp]: true,
  };
  const events: string[] = [];
  mock.rpc.mockImplementation((name: string) => {
    events.push(name);
    return {
      retry: () => ({
        abortSignal: async () => ({
          status: 200,
          error: null,
          data: replies[name],
        }),
      }),
    };
  });
  const send = vi.fn(async (_url: string, _init: RequestInit) => {
    events.push('shops');
    return shopResponse();
  });
  const consume = vi.fn(() => {
    events.push('admit');
    return true;
  });
  mock.reserve.mockImplementation(async () => {
    events.push('reserve');
    return { consume };
  });
  const dependencies = {
    isEnabled: vi.fn(() => true),
    selectMode: vi.fn<Dependencies['selectMode']>(async () => {
      events.push('select');
      return mode;
    }),
    prepareObservation: vi.fn<Dependencies['prepareObservation']>(
      async (bound) => {
        events.push('prepare');
        const transport = createJumiaPreflightShopsTransport(
          bound.scope,
          {
            ...bound.scope,
            accessToken: 'synthetic-jumia-token',
            tokenExpiresAt: NOW + 40_000,
          },
          send
        );
        return {
          observationId: bound.observationId,
          grantRevision: bound.grantRevision,
          observe: transport.observe,
        };
      }
    ),
  } satisfies Dependencies;
  return { input, dependencies, send, consume, events, replies, stop };
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.spyOn(Date, 'now').mockReturnValue(NOW);
  vi.stubGlobal('fetch', mock.fetch);
  mock.client.mockReturnValue({ rpc: mock.rpc });
});

afterEach(() => {
  expect(mock.fetch).not.toHaveBeenCalled();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('is hard-off without a trusted dependency object or without its approval', async () => {
  const { input, dependencies, events } = scenario();
  dependencies.isEnabled.mockReturnValue(false);

  await expect(run(input)).resolves.toEqual({ kind: 'disabled' });
  await expect(run(input, dependencies)).resolves.toEqual({ kind: 'disabled' });

  expect(mock.cronSecret).not.toHaveBeenCalled();
  expect(mock.sign).not.toHaveBeenCalled();
  expect(mock.client).not.toHaveBeenCalled();
  expect(events).toEqual([]);
});

it('rejects invalid cron authorization before mode selection or capability use', async () => {
  const { input, dependencies, events } = scenario();
  input.headers.set('authorization', 'Bearer invalid-synthetic-secret');

  await expect(run(input, dependencies)).resolves.toEqual({
    kind: 'unauthorized',
  });

  expect(mock.cronSecret).toHaveBeenCalledOnce();
  expect(mock.sign).not.toHaveBeenCalled();
  expect(mock.client).not.toHaveBeenCalled();
  expect(events).toEqual([]);
});

it.each([
  enrollment,
  accepted,
])('runs one exact $kind path, separate from page claim/finish authority', async (mode) => {
  const { input, dependencies, events, send } = scenario(mode);
  const isEnrollment = mode.kind === 'enrollment';
  const targetId = isEnrollment ? INTEGRATION : BATCH;

  await expect(run(input, dependencies)).resolves.toEqual({
    kind: isEnrollment ? 'enrolled' : 'stamped',
  });

  expect(events).toEqual([
    'select',
    ...(isEnrollment ? [] : [rpc.read]),
    rpc.begin,
    'prepare',
    'reserve',
    'admit',
    'shops',
    rpc.record,
    ...(isEnrollment ? [] : [rpc.stamp]),
  ]);
  expect(mock.rpc.mock.calls).toEqual([
    ...(isEnrollment ? [] : [[rpc.read, { p_environment: 'staging' }]]),
    [rpc.begin, { p_environment: 'staging', p_target_id: targetId }],
    [rpc.record, { p_observation_id: OBSERVATION }],
    ...(isEnrollment ? [] : [[rpc.stamp, { p_receipt_id: RESULT }]]),
  ]);
  const claims = (purpose: string, extra: object = {}) =>
    expect.objectContaining({
      aud: 'jumia-preflight-proof',
      role: 'jumia_preflight_proof_writer',
      jumia_proof_context: purpose,
      jumia_proof_environment: 'staging',
      ...extra,
    });
  expect(mock.sign.mock.calls).toEqual([
    ...(isEnrollment ? [] : [[claims('read-anchored-candidate')]]),
    [claims(`begin-${mode.kind}`, { jumia_proof_target: targetId })],
    [claims(`observe-${mode.kind}`, { jti: OBSERVATION })],
    ...(isEnrollment
      ? []
      : [[claims('stamp-receipt', { jti: RESULT, jumia_proof_batch: BATCH })]]),
  ]);
  const preparationBudget = dependencies.prepareObservation.mock.calls[0]?.[1];
  expect(mock.reserve).toHaveBeenCalledExactlyOnceWith({
    deadline: preparationBudget?.deadline,
    signal: preparationBudget?.signal,
    isCurrent: preparationBudget?.isCurrent,
  });
  expect(send).toHaveBeenCalledExactlyOnceWith(
    `${ORIGIN}/shops`,
    expect.objectContaining({
      method: 'GET',
      redirect: 'manual',
    })
  );
});

it.each([
  null,
  undefined,
  { ...ACCEPTED_TICKET.scope, batchId: 'not-a-batch' },
])('does not fall back when anchored candidate selection is unavailable (%#)', async (candidate) => {
  const { input, dependencies, events, replies } = scenario();
  replies[rpc.read] = candidate;

  await expect(run(input, dependencies)).resolves.toEqual({
    kind: 'unavailable',
  });

  expect(events).toEqual(['select', rpc.read]);
});

it('does not fall back to accepted discovery when the trusted enrollment target is unusable', async () => {
  const { input, dependencies, events } = scenario({
    ...enrollment,
    integrationId: 'invalid',
  });

  await expect(run(input, dependencies)).resolves.toEqual({
    kind: 'unavailable',
  });

  expect(events).toEqual(['select']);
  expect(mock.sign).not.toHaveBeenCalled();
});

it.each([
  'no-permit',
  'denied-admission',
  'late-permit',
] as const)('does not observe or issue proof on %s', async (reason) => {
  const { input, dependencies, send, consume, events, stop } = scenario();
  const pending = Promise.withResolvers<{ consume: typeof consume }>();
  mock.reserve.mockImplementationOnce(async () => {
    events.push('reserve');
    if (reason === 'no-permit') return null;
    if (reason === 'denied-admission') return { consume: () => false };
    stop.abort();
    return pending.promise;
  });

  await expect(run(input, dependencies)).resolves.toEqual({
    kind: reason === 'late-permit' ? 'interrupted' : 'unavailable',
  });
  pending.resolve({ consume });
  await pending.promise;

  expect(events).toEqual(beforeAdmit);
  expect(send).not.toHaveBeenCalled();
  expect(consume).not.toHaveBeenCalled();
});

it('does not issue or stamp evidence for a normalized-only nested client code', async () => {
  const { input, dependencies, send, events } = scenario();
  send.mockResolvedValueOnce(
    shopResponse([
      {
        ...SHOP,
        businessClients: SHOP.businessClients.map((client) => ({
          ...client,
          code: 'ng-jumia',
        })),
      },
    ])
  );

  await expect(run(input, dependencies)).resolves.toEqual({
    kind: 'unavailable',
  });

  expect(send).toHaveBeenCalledOnce();
  expect(events).toEqual([...beforeAdmit, 'admit']);
});
