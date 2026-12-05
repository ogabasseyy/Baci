import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createServiceClient } from '@/lib/supabase/service';
import { createSantaSavingsReviewQueue } from './santa-savings-review-queue';

vi.mock('@/lib/supabase/service', () => ({ createServiceClient: vi.fn() }));

const merchantId = '10000000-0000-4000-8000-000000000001';
const goalId = '20000000-0000-4000-8000-000000000001';
const scope = { goalId, merchantId };

beforeEach(() => {
  vi.stubEnv('CRON_SECRET', 'synthetic-cron-key');
});

afterEach(() => {
  vi.resetAllMocks();
  vi.unstubAllEnvs();
});

it('requires the cron secret and fails closed when it is missing', () => {
  expect(createSantaSavingsReviewQueue(new Headers())).toBeNull();
  expect(
    createSantaSavingsReviewQueue(
      new Headers({ Authorization: 'Bearer wrong-cron-key' })
    )
  ).toBeNull();
  const headers = new Headers({ Authorization: 'Bearer synthetic-cron-key' });
  expect(createSantaSavingsReviewQueue(headers)).not.toBeNull();
  vi.stubEnv('CRON_SECRET', undefined);
  expect(createSantaSavingsReviewQueue(headers)).toBeNull();
  expect(createServiceClient).not.toHaveBeenCalled();
});

it('rotates the named case only while it is pending and not quarantined', async () => {
  const query = {
    update: vi.fn().mockReturnThis(),
    eq: vi.fn().mockReturnThis(),
    is: vi.fn().mockReturnThis(),
    select: vi.fn().mockReturnThis(),
    maybeSingle: vi
      .fn()
      .mockResolvedValueOnce({
        data: { goal_id: goalId },
        error: null,
      })
      .mockResolvedValueOnce({ data: null, error: null }),
  };
  vi.mocked(createServiceClient).mockReturnValue({
    from: vi.fn().mockReturnValue(query),
  } as unknown as ReturnType<typeof createServiceClient>);
  const queue = createSantaSavingsReviewQueue(
    new Headers({ Authorization: 'Bearer synthetic-cron-key' })
  );

  await expect(queue?.rotate(scope)).resolves.toBe(true);
  await expect(queue?.rotate(scope)).resolves.toBe(false);

  expect(query.update).toHaveBeenCalledWith({
    chatwoot_checked_at: expect.any(String),
  });
  expect(query.eq).toHaveBeenCalledWith('goal_id', goalId);
  expect(query.eq).toHaveBeenCalledWith('merchant_id', merchantId);
  expect(query.is).toHaveBeenCalledWith('chatwoot_conversation_id', null);
  expect(query.is).toHaveBeenCalledWith('chatwoot_quarantined_at', null);
  expect(query.select).toHaveBeenCalledWith('goal_id');
});

it('exposes only queue operations and opens the database lazily', async () => {
  const updateChain = {
    eq: vi.fn().mockReturnThis(),
    is: vi.fn().mockReturnThis(),
    select: vi.fn().mockReturnThis(),
    maybeSingle: vi
      .fn()
      .mockResolvedValueOnce({
        data: { goal_id: goalId },
        error: null,
      })
      .mockResolvedValueOnce({ data: null, error: null }),
  };
  const update = vi.fn().mockReturnValue(updateChain);
  const from = vi.fn().mockReturnValue({ update });
  const rpc = vi.fn().mockResolvedValue({ data: null, error: null });
  vi.mocked(createServiceClient).mockReturnValue({
    from,
    rpc,
  } as unknown as ReturnType<typeof createServiceClient>);
  const queue = createSantaSavingsReviewQueue(
    new Headers({ Authorization: 'Bearer synthetic-cron-key' })
  );

  expect(Object.keys(queue ?? {}).sort()).toEqual([
    'findUnboundPending',
    'list',
    'markDelivered',
    'quarantine',
    'reserve',
    'rotate',
  ]);
  expect(createServiceClient).not.toHaveBeenCalled();
  await expect(
    Promise.all([
      queue?.findUnboundPending([]),
      queue?.markDelivered(scope, 42),
    ])
  ).resolves.toEqual([null, true]);
  await expect(queue?.markDelivered(scope, 43)).resolves.toBe(false);
  expect(createServiceClient).toHaveBeenCalledExactlyOnceWith();
  expect(rpc).toHaveBeenCalledExactlyOnceWith(
    'find_unbound_santa_savings_case',
    {
      p_configured_merchant_ids: [],
    }
  );
  expect(from).toHaveBeenCalledWith('santa_savings_entries');
  expect(update).toHaveBeenCalledWith({ chatwoot_conversation_id: 42 });
  expect(updateChain.eq).toHaveBeenCalledWith('goal_id', goalId);
  expect(updateChain.eq).toHaveBeenCalledWith('merchant_id', merchantId);
  expect(updateChain.is).toHaveBeenCalledWith('chatwoot_conversation_id', null);
  expect(updateChain.is).toHaveBeenCalledWith('chatwoot_quarantined_at', null);
});

it('passes normalized UUIDs to the pending-case probe and returns the unbound merchant ID', async () => {
  const unboundMerchantId = '10000000-0000-4000-8000-000000000003';
  const rpc = vi
    .fn()
    .mockResolvedValue({ data: unboundMerchantId, error: null });
  const from = vi.fn();
  vi.mocked(createServiceClient).mockReturnValue({
    from,
    rpc,
  } as unknown as ReturnType<typeof createServiceClient>);
  const queue = createSantaSavingsReviewQueue(
    new Headers({ Authorization: 'Bearer synthetic-cron-key' })
  );
  const merchantIds = [
    '10000000-0000-4000-8000-000000000001',
    '10000000-0000-4000-8000-00000000000A',
  ];

  await expect(queue?.findUnboundPending(merchantIds)).resolves.toEqual({
    merchant_id: unboundMerchantId,
  });
  expect(rpc).toHaveBeenCalledExactlyOnceWith(
    'find_unbound_santa_savings_case',
    {
      p_configured_merchant_ids: [
        '10000000-0000-4000-8000-000000000001',
        '10000000-0000-4000-8000-00000000000a',
      ],
    }
  );
  expect(from).not.toHaveBeenCalled();
});

it('rejects a malformed binding list before opening a database client', async () => {
  const queue = createSantaSavingsReviewQueue(
    new Headers({ Authorization: 'Bearer synthetic-cron-key' })
  );

  await expect(queue?.findUnboundPending(['invalid-id'])).rejects.toThrow(
    'Invalid Santa staff inbox merchant IDs'
  );
  expect(createServiceClient).not.toHaveBeenCalled();
});

it('marks an undelivered case once and reports when another worker marked it', async () => {
  const query = {
    update: vi.fn().mockReturnThis(),
    eq: vi.fn().mockReturnThis(),
    is: vi.fn().mockReturnThis(),
    select: vi.fn().mockReturnThis(),
    maybeSingle: vi
      .fn()
      .mockResolvedValueOnce({ data: { goal_id: goalId }, error: null })
      .mockResolvedValueOnce({ data: null, error: null }),
  };
  vi.mocked(createServiceClient).mockReturnValue({
    from: vi.fn().mockReturnValue(query),
  } as unknown as ReturnType<typeof createServiceClient>);
  const queue = createSantaSavingsReviewQueue(
    new Headers({ Authorization: 'Bearer synthetic-cron-key' })
  );

  await expect(queue?.quarantine(scope)).resolves.toBe(true);
  await expect(queue?.quarantine(scope)).resolves.toBe(false);
  expect(query.update).toHaveBeenCalledWith({
    chatwoot_quarantined_at: expect.any(String),
  });
  expect(query.eq).toHaveBeenCalledWith('goal_id', goalId);
  expect(query.eq).toHaveBeenCalledWith('merchant_id', merchantId);
  expect(query.is).toHaveBeenCalledWith('chatwoot_conversation_id', null);
  expect(query.is).toHaveBeenCalledWith('chatwoot_quarantined_at', null);
  expect(query.select).toHaveBeenCalledWith('goal_id');
});

type Queue = NonNullable<ReturnType<typeof createSantaSavingsReviewQueue>>;

it.each([
  {
    operation: 'rotate',
    run: (queue: Queue, caseScope: typeof scope) => queue.rotate(caseScope),
  },
  {
    operation: 'quarantine',
    run: (queue: Queue, caseScope: typeof scope) => queue.quarantine(caseScope),
  },
  {
    operation: 'reserve',
    run: (queue: Queue, caseScope: typeof scope) =>
      queue.reserve(caseScope, null),
  },
  {
    operation: 'markDelivered',
    run: (queue: Queue, caseScope: typeof scope) =>
      queue.markDelivered(caseScope, 42),
  },
])('does not $operation a goal belonging to another merchant', async ({
  run,
}) => {
  const filters = new Map<string, unknown>();
  const stored = new Map([
    ['goal_id', goalId],
    ['merchant_id', merchantId],
  ]);
  const query = {
    update: vi.fn(() => {
      filters.clear();
      return query;
    }),
    eq: vi.fn((field: string, value: unknown) => {
      filters.set(field, value);
      return query;
    }),
    is: vi.fn().mockReturnThis(),
    select: vi.fn().mockReturnThis(),
    maybeSingle: vi.fn(async () => ({
      // Without a merchant predicate, the correct goal ID matches any request.
      data: [...filters].every(([field, value]) => stored.get(field) === value)
        ? { goal_id: goalId }
        : null,
      error: null,
    })),
  };
  vi.mocked(createServiceClient).mockReturnValue({
    from: vi.fn().mockReturnValue(query),
  } as unknown as ReturnType<typeof createServiceClient>);
  const queue = createSantaSavingsReviewQueue(
    new Headers({ Authorization: 'Bearer synthetic-cron-key' })
  );
  if (!queue) throw new Error('Missing test queue');

  const wrongMerchantId = '10000000-0000-4000-8000-000000000002';
  await expect(
    run(queue, { goalId, merchantId: wrongMerchantId })
  ).resolves.toBe(false);
  await expect(run(queue, scope)).resolves.toBe(true);
  expect(query.eq).toHaveBeenCalledWith('merchant_id', wrongMerchantId);
  expect(query.eq).toHaveBeenCalledWith('merchant_id', merchantId);
});
