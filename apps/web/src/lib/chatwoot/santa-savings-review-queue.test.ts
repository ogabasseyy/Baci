import { afterEach, expect, it, vi } from 'vitest';
import { createServiceClient } from '@/lib/supabase/service';
import { createSantaSavingsReviewQueue } from './santa-savings-review-queue';

vi.mock('@/lib/supabase/service', () => ({ createServiceClient: vi.fn() }));

afterEach(() => {
  vi.resetAllMocks();
  vi.unstubAllEnvs();
});

it('refuses to open the queue without the worker secret', () => {
  vi.stubEnv('CRON_SECRET', 'synthetic-cron-key');

  expect(createSantaSavingsReviewQueue(new Headers())).toBeNull();
  expect(createServiceClient).not.toHaveBeenCalled();
});

it('rotates the named case only while it is pending and not quarantined', async () => {
  vi.stubEnv('CRON_SECRET', 'synthetic-cron-key');
  const query = {
    update: vi.fn().mockReturnThis(),
    eq: vi.fn().mockReturnThis(),
    is: vi.fn().mockReturnThis(),
    select: vi.fn().mockReturnThis(),
    maybeSingle: vi
      .fn()
      .mockResolvedValueOnce({
        data: { goal_id: 'synthetic-goal' },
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

  await expect(queue?.rotate('synthetic-goal')).resolves.toBe(true);
  await expect(queue?.rotate('synthetic-goal')).resolves.toBe(false);

  expect(query.update).toHaveBeenCalledWith({
    chatwoot_checked_at: expect.any(String),
  });
  expect(query.eq).toHaveBeenCalledWith('goal_id', 'synthetic-goal');
  expect(query.is).toHaveBeenCalledWith('chatwoot_conversation_id', null);
  expect(query.is).toHaveBeenCalledWith('chatwoot_quarantined_at', null);
  expect(query.select).toHaveBeenCalledWith('goal_id');
});

it('exposes only queue operations and opens the database lazily', async () => {
  vi.stubEnv('CRON_SECRET', 'synthetic-cron-key');
  const updateChain = {
    eq: vi.fn().mockReturnThis(),
    is: vi.fn().mockReturnThis(),
    select: vi.fn().mockReturnThis(),
    maybeSingle: vi
      .fn()
      .mockResolvedValueOnce({
        data: { goal_id: 'synthetic-goal' },
        error: null,
      })
      .mockResolvedValueOnce({ data: null, error: null }),
  };
  const update = vi.fn().mockReturnValue(updateChain);
  const from = vi.fn().mockReturnValue({ update });
  vi.mocked(createServiceClient).mockReturnValue({
    from,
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
  await expect(queue?.markDelivered('synthetic-goal', 42)).resolves.toBe(true);
  await expect(queue?.markDelivered('synthetic-goal', 43)).resolves.toBe(false);
  expect(createServiceClient).toHaveBeenCalledWith();
  expect(from).toHaveBeenCalledWith('santa_savings_entries');
  expect(update).toHaveBeenCalledWith({ chatwoot_conversation_id: 42 });
  expect(updateChain.eq).toHaveBeenCalledWith('goal_id', 'synthetic-goal');
  expect(updateChain.is).toHaveBeenCalledWith('chatwoot_conversation_id', null);
  expect(updateChain.is).toHaveBeenCalledWith('chatwoot_quarantined_at', null);
});

it('checks only the merchant ID of one pending case outside the configured bindings', async () => {
  vi.stubEnv('CRON_SECRET', 'synthetic-cron-key');
  const query = {
    select: vi.fn().mockReturnThis(),
    not: vi.fn().mockReturnThis(),
    is: vi.fn().mockReturnThis(),
    limit: vi.fn().mockReturnThis(),
    maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
  };
  vi.mocked(createServiceClient).mockReturnValue({
    from: vi.fn().mockReturnValue(query),
  } as unknown as ReturnType<typeof createServiceClient>);
  const queue = createSantaSavingsReviewQueue(
    new Headers({ Authorization: 'Bearer synthetic-cron-key' })
  );
  const merchantIds = [
    '10000000-0000-4000-8000-000000000001',
    '10000000-0000-4000-8000-00000000000A',
  ];

  await queue?.findUnboundPending(merchantIds);

  expect(query.select).toHaveBeenCalledWith('merchant_id');
  expect(query.not).toHaveBeenNthCalledWith(1, 'decision', 'is', null);
  expect(query.is).toHaveBeenCalledWith('chatwoot_conversation_id', null);
  expect(query.is).toHaveBeenCalledWith('chatwoot_quarantined_at', null);
  expect(query.not).toHaveBeenNthCalledWith(
    2,
    'merchant_id',
    'in',
    '(10000000-0000-4000-8000-000000000001,10000000-0000-4000-8000-00000000000a)'
  );
  expect(query.limit).toHaveBeenCalledWith(1);
});

it.each([
  { merchantIds: [] },
  { merchantIds: ['invalid-id'] },
])('rejects a missing or malformed binding list before opening a database client ($merchantIds)', async ({
  merchantIds,
}) => {
  vi.stubEnv('CRON_SECRET', 'synthetic-cron-key');
  const queue = createSantaSavingsReviewQueue(
    new Headers({ Authorization: 'Bearer synthetic-cron-key' })
  );

  await expect(queue?.findUnboundPending(merchantIds)).rejects.toThrow(
    'Invalid Santa staff inbox merchant IDs'
  );
  expect(createServiceClient).not.toHaveBeenCalled();
});

it('marks an undelivered case once and reports when another worker marked it', async () => {
  vi.stubEnv('CRON_SECRET', 'synthetic-cron-key');
  const goalId = '20000000-0000-4000-8000-000000000001';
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

  await expect(queue?.quarantine(goalId)).resolves.toBe(true);
  await expect(queue?.quarantine(goalId)).resolves.toBe(false);
  expect(query.update).toHaveBeenCalledWith({
    chatwoot_quarantined_at: expect.any(String),
  });
  expect(query.eq).toHaveBeenCalledWith('goal_id', goalId);
  expect(query.is).toHaveBeenCalledWith('chatwoot_conversation_id', null);
  expect(query.is).toHaveBeenCalledWith('chatwoot_quarantined_at', null);
  expect(query.select).toHaveBeenCalledWith('goal_id');
});
