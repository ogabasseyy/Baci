import { afterEach, describe, expect, it, vi } from 'vitest';
import { getMerchantInboxBindings } from '@/lib/chatwoot/merchant-inbox-config';
import { deliverSantaSavingsCase } from '@/lib/chatwoot/santa-savings-review';
import { logger } from '@/lib/logger';
import { createServiceClient } from '@/lib/supabase/service';
import { GET, HEAD } from './route';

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
const unboundMerchantId = '10000000-0000-4000-8000-000000000003';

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
  it('rejects HEAD without starting a worker, even with the cron secret', async () => {
    vi.stubEnv('CRON_SECRET', 'synthetic-cron-key');
    const request = new Request('https://example.invalid/cron', {
      method: 'HEAD',
      headers: { Authorization: 'Bearer synthetic-cron-key' },
    });
    const response = HEAD(request);
    expect(response.status).toBe(405);
    expect(response.headers.get('allow')).toBe('GET');
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(createServiceClient).not.toHaveBeenCalled();
    expect(deliverSantaSavingsCase).not.toHaveBeenCalled();
  });

  it('requires the cron secret before opening a database client', async () => {
    vi.stubEnv('CRON_SECRET', 'synthetic-cron-key');
    const response = await GET(new Request('https://example.invalid/cron'));
    expect(response.status).toBe(401);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(createServiceClient).not.toHaveBeenCalled();
  });

  it.each([
    { status: 200 },
    { status: 503, merchantId: unboundMerchantId },
    { status: 503, errorCode: '40001', loggedCode: '40001' },
    { status: 503, errorCode: 'SYNTHETIC_PRIVATE_CODE' },
  ])('checks the inbox state and safe diagnostics ($status, $errorCode)', async (scenario) => {
    const { status, merchantId, errorCode, loggedCode } = scenario;
    vi.stubEnv('CRON_SECRET', 'synthetic-cron-key');
    vi.mocked(getMerchantInboxBindings).mockReturnValue([]);
    const from = vi.fn();
    const error = errorCode && { code: errorCode, message: 'Private letter' };
    const rpc = vi.fn().mockResolvedValue({ data: merchantId ?? null, error });
    vi.mocked(createServiceClient).mockReturnValue({
      from,
      rpc,
    } as unknown as ReturnType<typeof createServiceClient>);
    const response = await requestCron();
    expect(response.status).toBe(status);
    expect(response.headers.get('cache-control')).toBe('no-store');
    const state = errorCode ? 'binding_check_failed' : 'missing_binding';
    expect(await response.json()).toEqual({
      ...emptyCounts,
      ...(status === 503
        ? { bindingStatus: state }
        : { status: 'not_configured' }),
    });
    expect(rpc).toHaveBeenCalledExactlyOnceWith(
      'find_unbound_santa_savings_case',
      {
        p_configured_merchant_ids: [],
      }
    );
    expect(from).not.toHaveBeenCalled();
    if (errorCode) {
      expect(logger.error).toHaveBeenCalledExactlyOnceWith({
        message: 'Santa Savings staff delivery failed',
        stage: 'check_staff_bindings',
        code: loggedCode,
        goalId: undefined,
      });
    } else if (merchantId) {
      expect(logger.error).toHaveBeenCalledWith({
        message: 'Pending Santa Savings case has no staff inbox binding',
        merchantId,
      });
    } else {
      expect(logger.error).not.toHaveBeenCalled();
    }
    expect(deliverSantaSavingsCase).not.toHaveBeenCalled();
  });

  it.each([
    { writesRaced: false, unbound: false, httpStatus: 500 },
    { writesRaced: false, unbound: true, httpStatus: 503 },
    { writesRaced: true, unbound: false, httpStatus: 200 },
  ])('reports a mixed batch with HTTP $httpStatus', async (batch) => {
    const { writesRaced, unbound } = batch;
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
      update,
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
    const rpc = vi.fn().mockResolvedValue({ data: null, error: null });
    if (unbound)
      rpc.mockResolvedValueOnce({ data: unboundMerchantId, error: null });
    vi.mocked(createServiceClient).mockReturnValue({
      from: vi.fn().mockReturnValue(query),
      rpc,
    } as unknown as ReturnType<typeof createServiceClient>);
    vi.mocked(getMerchantInboxBindings).mockReturnValue([binding]);
    vi.mocked(deliverSantaSavingsCase).mockImplementation(
      async (_binding, _entry, reserveAttempt) => {
        expect(await reserveAttempt()).toBe(true);
        return 42;
      }
    );

    const response = await requestCron();
    expect(response.status).toBe(batch.httpStatus);
    expect(await response.json()).toEqual({
      delivered: writesRaced ? 0 : 1,
      pending: 0,
      failed: 0,
      skipped: writesRaced ? 3 : 1,
      ...(!writesRaced && { quarantined: 1, status: 'partial_failure' }),
      ...(unbound && { bindingStatus: 'missing_binding' }),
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
    const query = {
      select: vi.fn().mockReturnThis(),
      not: vi.fn().mockReturnThis(),
      is: vi.fn().mockReturnThis(),
      in: vi.fn().mockReturnThis(),
      order: vi.fn().mockReturnThis(),
      update: vi.fn(),
      limit: vi.fn().mockResolvedValue({
        data:
          source === 'list'
            ? [
                {
                  merchant_id: unboundMerchantId,
                  letter: 'Synthetic private letter',
                },
              ]
            : [],
        error: null,
      }),
    };
    vi.mocked(createServiceClient).mockReturnValue({
      from: vi.fn().mockReturnValue(query),
      rpc: vi.fn().mockResolvedValue({
        data: source === 'probe' ? unboundMerchantId : null,
        error: null,
      }),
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
        merchantId: unboundMerchantId,
      });
    }
    expect(query.update).not.toHaveBeenCalled();
    expect(deliverSantaSavingsCase).not.toHaveBeenCalled();
  });
});
