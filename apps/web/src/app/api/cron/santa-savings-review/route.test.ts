import { afterEach, describe, expect, it, vi } from 'vitest';
import { getMerchantInboxBindings } from '@/lib/chatwoot/merchant-inbox-config';
import { deliverSantaSavingsCase } from '@/lib/chatwoot/santa-savings-review';
import { logger } from '@/lib/logger';
import { createServiceClient } from '@/lib/supabase/service';
import { GET } from './route';

vi.mock('@/lib/chatwoot/merchant-inbox-config', () => ({
  getMerchantInboxBindings: vi.fn(),
}));
vi.mock('@/lib/chatwoot/santa-savings-review', () => ({
  deliverSantaSavingsCase: vi.fn(),
}));
vi.mock('@/lib/supabase/service', () => ({ createServiceClient: vi.fn() }));
vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn() } }));

const binding = {
  merchantId: '10000000-0000-4000-8000-000000000001',
  accountId: 1,
  inboxId: 2,
  apiAccessToken: 'synthetic-chatwoot-token',
  apiOrigin: 'https://example.invalid',
};
const emptyCounts = { delivered: 0, pending: 0, failed: 0 };

function requestCron() {
  return GET(
    new Request('https://example.invalid/cron', {
      headers: { Authorization: 'Bearer synthetic-cron-key' },
    })
  );
}

function mockCaseWrite(goalId: string, didUpdate: () => boolean) {
  const query = {
    is: () => query,
    select: () => query,
    maybeSingle: async () => ({
      data: didUpdate() ? { goal_id: goalId } : null,
      error: null,
    }),
  };
  return query;
}

afterEach(() => {
  vi.resetAllMocks();
  vi.unstubAllEnvs();
});

describe('Santa Savings review worker', () => {
  it('requires the cron secret before opening a database client', async () => {
    vi.stubEnv('CRON_SECRET', 'synthetic-cron-key');
    const response = await GET(new Request('https://example.invalid/cron'));

    expect(response.status).toBe(401);
    expect(createServiceClient).not.toHaveBeenCalled();
  });

  it.each([
    { data: null, status: 200, expected: { status: 'not_configured' } },
    {
      data: { merchant_id: '10000000-0000-4000-8000-000000000003' },
      status: 503,
      expected: { bindingStatus: 'missing_binding' },
    },
  ])('checks the queue before reporting the no-inbox state ($status)', async ({
    data,
    status,
    expected,
  }) => {
    vi.stubEnv('CRON_SECRET', 'synthetic-cron-key');
    vi.mocked(getMerchantInboxBindings).mockReturnValue([]);
    const query = {
      select: vi.fn().mockReturnThis(),
      not: vi.fn().mockReturnThis(),
      is: vi.fn().mockReturnThis(),
      limit: vi.fn().mockReturnThis(),
      maybeSingle: vi.fn().mockResolvedValue({ data, error: null }),
    };
    vi.mocked(createServiceClient).mockReturnValue({
      from: vi.fn().mockReturnValue(query),
    } as unknown as ReturnType<typeof createServiceClient>);

    const response = await requestCron();

    expect(response.status).toBe(status);
    expect(await response.json()).toEqual({ ...emptyCounts, ...expected });
    expect(query.select).toHaveBeenCalledExactlyOnceWith('merchant_id');
    expect(query.limit).toHaveBeenCalledExactlyOnceWith(1);
    expect(query.not.mock.calls).toEqual([['decision', 'is', null]]);
    if (data) {
      expect(logger.error).toHaveBeenCalledWith({
        message: 'Pending Santa Savings case has no staff inbox binding',
        merchantId: data.merchant_id,
      });
    } else {
      expect(logger.error).not.toHaveBeenCalled();
    }
    expect(deliverSantaSavingsCase).not.toHaveBeenCalled();
  });

  it.each([
    false,
    true,
  ])('processes cases without counting raced writes as failures (race: %s)', async (writesRaced) => {
    vi.stubEnv('CRON_SECRET', 'synthetic-cron-key');
    const row = {
      goal_id: '20000000-0000-4000-8000-000000000001',
      merchant_id: binding.merchantId,
      customer_id: '30000000-0000-4000-8000-000000000001',
      decision: 'review',
      letter: 'Synthetic letter',
      good_deed: 'A synthetic good deed',
      device_name: 'Synthetic device',
      device_price: 1000,
      verified_amount: 800,
      chatwoot_attempted_at: '2026-12-07T08:00:00Z',
    };
    const malformed = {
      ...row,
      goal_id: '20000000-0000-4000-8000-000000000002',
      letter: null,
    };
    const stale = {
      ...row,
      goal_id: '20000000-0000-4000-8000-000000000003',
    };
    const quarantined = new Set<string>();
    const delivered = new Set<string>();
    const quarantine = {
      eq: vi.fn((_column: string, goalId: string) =>
        mockCaseWrite(goalId, () => {
          const didUpdate = !writesRaced && !quarantined.has(goalId);
          quarantined.add(goalId);
          return didUpdate;
        })
      ),
    };
    const claim = {
      eq: vi.fn().mockReturnThis(),
      is: vi.fn().mockReturnThis(),
      select: vi.fn().mockReturnThis(),
      maybeSingle: vi
        .fn()
        .mockResolvedValue({ error: null, data: { goal_id: row.goal_id } }),
    };
    const update = vi.fn((value: object) => {
      if ('chatwoot_attempted_at' in value) return claim;
      if ('chatwoot_quarantined_at' in value) return quarantine;
      if ('chatwoot_conversation_id' in value) {
        return {
          eq: (_column: string, goalId: string) =>
            mockCaseWrite(goalId, () => {
              delivered.add(goalId);
              return !writesRaced;
            }),
        };
      }
      return {
        eq: (_column: string, goalId: string) =>
          mockCaseWrite(goalId, () => {
            if (goalId !== stale.goal_id) return true;
            delivered.add(goalId);
            return false;
          }),
      };
    });
    const filteredColumns = new Set<string>();
    const query = {
      select: vi.fn().mockReturnThis(),
      not: vi.fn().mockReturnThis(),
      in: vi.fn().mockReturnThis(),
      is: vi.fn(function (this: object, column: string) {
        filteredColumns.add(column);
        return this;
      }),
      order: vi.fn().mockReturnThis(),
      limit: vi.fn().mockImplementation(async () => ({
        data: [malformed, stale, row].filter(
          ({ goal_id }) =>
            !delivered.has(goal_id) &&
            !(
              filteredColumns.has('chatwoot_quarantined_at') &&
              quarantined.has(goal_id)
            )
        ),
        error: null,
      })),
    };
    const missingBindingQuery = {
      select: vi.fn().mockReturnThis(),
      not: vi.fn().mockReturnThis(),
      is: vi.fn().mockReturnThis(),
      limit: vi.fn().mockReturnThis(),
      maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
    };
    const from = vi.fn().mockImplementation(() => ({
      select: (columns: string) =>
        columns === 'merchant_id' ? missingBindingQuery : query,
      update,
    }));
    vi.mocked(createServiceClient).mockReturnValue({
      from,
    } as unknown as ReturnType<typeof createServiceClient>);
    vi.mocked(getMerchantInboxBindings).mockReturnValue([binding]);
    vi.mocked(deliverSantaSavingsCase).mockImplementation(
      async (_binding, _entry, reserveAttempt) => {
        expect(await reserveAttempt()).toBe(true);
        return 42;
      }
    );

    const response = await requestCron();

    expect(response.status).toBe(writesRaced ? 200 : 207);
    expect(await response.json()).toEqual({
      delivered: writesRaced ? 0 : 1,
      pending: 0,
      failed: 0,
      skipped: writesRaced ? 3 : 1,
      ...(!writesRaced && { quarantined: 1, status: 'partial_failure' }),
    });
    const quarantineLog = {
      message: 'Quarantined malformed Santa Savings staff case',
      goalId: malformed.goal_id,
    };
    if (writesRaced) expect(logger.error).not.toHaveBeenCalled();
    else expect(logger.error).toHaveBeenCalledWith(quarantineLog);
    expect(quarantine.eq).toHaveBeenCalledExactlyOnceWith(
      'goal_id',
      malformed.goal_id
    );
    expect(query.in).toHaveBeenCalledWith('merchant_id', [row.merchant_id]);
    expect(query.limit).toHaveBeenCalledWith(4);
    expect(deliverSantaSavingsCase).toHaveBeenCalledOnce();
    expect(claim.eq).toHaveBeenCalledWith(
      'chatwoot_attempted_at',
      row.chatwoot_attempted_at
    );
    expect(update).toHaveBeenLastCalledWith({ chatwoot_conversation_id: 42 });

    const retry = await requestCron();
    expect(retry.status).toBe(200);
    expect(await retry.json()).toEqual(emptyCounts);
    expect(quarantine.eq).toHaveBeenCalledTimes(1);
    expect(deliverSantaSavingsCase).toHaveBeenCalledOnce();
  });

  it.each([
    'probe',
    'list',
  ])('skips unbound cases found by %s', async (source) => {
    vi.stubEnv('CRON_SECRET', 'synthetic-cron-key');
    vi.mocked(getMerchantInboxBindings).mockReturnValue([binding]);
    const unbound = { merchant_id: '10000000-0000-4000-8000-000000000003' };
    const query = {
      select: vi.fn().mockReturnThis(),
      not: vi.fn().mockReturnThis(),
      is: vi.fn().mockReturnThis(),
      in: vi.fn().mockReturnThis(),
      order: vi.fn().mockReturnThis(),
      update: vi.fn(),
      limit: vi.fn((limit: number) =>
        limit === 1
          ? {
              maybeSingle: async () => ({
                data: source === 'probe' ? unbound : null,
                error: null,
              }),
            }
          : Promise.resolve({
              data:
                source === 'list'
                  ? [{ ...unbound, letter: 'Synthetic private letter' }]
                  : [],
              error: null,
            })
      ),
    };
    vi.mocked(createServiceClient).mockReturnValue({
      from: vi.fn().mockReturnValue(query),
    } as unknown as ReturnType<typeof createServiceClient>);

    const response = await requestCron();
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({
      ...emptyCounts,
      bindingStatus: 'missing_binding',
      ...(source === 'list' && { skipped: 1 }),
    });
    if (source === 'list') {
      expect(logger.warn).toHaveBeenCalledExactlyOnceWith({
        message: 'Listed Santa Savings case has no staff inbox binding',
      });
    }
    expect(query.update).not.toHaveBeenCalled();
    expect(deliverSantaSavingsCase).not.toHaveBeenCalled();
  });
});
