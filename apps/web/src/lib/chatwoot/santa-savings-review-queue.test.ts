import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { getCronSecret } from '@/env';
import { createServiceClient } from '@/lib/supabase/service';
import { createSantaSavingsReviewQueue } from './santa-savings-review-queue';

vi.mock('@/env', () => ({ getCronSecret: vi.fn() }));
vi.mock('@/lib/supabase/service', () => ({ createServiceClient: vi.fn() }));

beforeEach(() => {
  vi.mocked(getCronSecret).mockReturnValue('synthetic-cron-key');
});

afterEach(() => {
  vi.resetAllMocks();
  vi.unstubAllEnvs();
});

it('uses the central cron secret and fails closed without it', () => {
  vi.stubEnv('CRON_SECRET', 'stale-cron-key');
  expect(createSantaSavingsReviewQueue(new Headers())).toBeNull();
  expect(
    createSantaSavingsReviewQueue(
      new Headers({ Authorization: 'Bearer stale-cron-key' })
    )
  ).toBeNull();
  const headers = new Headers({ Authorization: 'Bearer synthetic-cron-key' });
  expect(createSantaSavingsReviewQueue(headers)).not.toBeNull();
  vi.mocked(getCronSecret).mockReturnValue(undefined);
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
      queue?.markDelivered('synthetic-goal', 42),
    ])
  ).resolves.toEqual([null, true]);
  await expect(queue?.markDelivered('synthetic-goal', 43)).resolves.toBe(false);
  expect(createServiceClient).toHaveBeenCalledExactlyOnceWith();
  expect(rpc).toHaveBeenCalledExactlyOnceWith(
    'find_unbound_santa_savings_case',
    {
      p_configured_merchant_ids: [],
    }
  );
  expect(from).toHaveBeenCalledWith('santa_savings_entries');
  expect(update).toHaveBeenCalledWith({ chatwoot_conversation_id: 42 });
  expect(updateChain.eq).toHaveBeenCalledWith('goal_id', 'synthetic-goal');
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
