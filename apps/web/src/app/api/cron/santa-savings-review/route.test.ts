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

  it('reports that staff delivery is unavailable when no inbox is configured', async () => {
    vi.stubEnv('CRON_SECRET', 'synthetic-cron-key');
    vi.mocked(getMerchantInboxBindings).mockReturnValue([]);

    const response = await GET(
      new Request('https://example.invalid/cron', {
        headers: { Authorization: 'Bearer synthetic-cron-key' },
      })
    );

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ status: 'not_configured' });
    expect(createServiceClient).not.toHaveBeenCalled();
  });

  it('advances a malformed row and delivers healthy cases even when another binding is missing', async () => {
    vi.stubEnv('CRON_SECRET', 'synthetic-cron-key');
    const row = {
      goal_id: '20000000-0000-4000-8000-000000000001',
      merchant_id: '10000000-0000-4000-8000-000000000001',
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
    const eq = vi.fn().mockResolvedValue({ error: null });
    const claim = {
      eq: vi.fn().mockReturnThis(),
      is: vi.fn().mockReturnThis(),
      select: vi.fn().mockReturnThis(),
      maybeSingle: vi
        .fn()
        .mockResolvedValue({ error: null, data: { goal_id: row.goal_id } }),
    };
    const update = vi.fn((value: object) =>
      'chatwoot_attempted_at' in value ? claim : { eq }
    );
    const query = {
      select: vi.fn().mockReturnThis(),
      not: vi.fn().mockReturnThis(),
      in: vi.fn().mockReturnThis(),
      is: vi.fn().mockReturnThis(),
      order: vi.fn().mockReturnThis(),
      limit: vi.fn().mockResolvedValue({ data: [malformed, row], error: null }),
      update,
    };
    const missingBindingQuery = {
      select: vi.fn().mockReturnThis(),
      not: vi.fn().mockReturnThis(),
      is: vi.fn().mockReturnThis(),
      limit: vi.fn().mockReturnThis(),
      maybeSingle: vi.fn().mockResolvedValue({
        data: { merchant_id: '10000000-0000-4000-8000-000000000003' },
        error: null,
      }),
    };
    const from = vi.fn().mockImplementation(() => ({
      select: (columns: string) =>
        columns === 'merchant_id' ? missingBindingQuery : query,
      update,
    }));
    vi.mocked(createServiceClient).mockReturnValue({
      from,
    } as unknown as ReturnType<typeof createServiceClient>);
    const binding = {
      merchantId: row.merchant_id,
      accountId: 1,
      inboxId: 2,
      apiAccessToken: 'synthetic-chatwoot-token',
      apiOrigin: 'https://example.invalid',
    };
    vi.mocked(getMerchantInboxBindings).mockReturnValue([binding]);
    vi.mocked(deliverSantaSavingsCase).mockImplementation(
      async (_binding, _entry, reserveAttempt) => {
        expect(await reserveAttempt()).toBe(true);
        return 42;
      }
    );

    const response = await GET(
      new Request('https://example.invalid/cron', {
        headers: { Authorization: 'Bearer synthetic-cron-key' },
      })
    );

    expect(response.status).toBe(207);
    expect(createServiceClient).toHaveBeenCalledWith();
    expect(await response.json()).toEqual({
      delivered: 1,
      pending: 0,
      failed: 1,
      status: 'partial_failure',
      bindingStatus: 'missing_binding',
    });
    expect(logger.error).toHaveBeenCalledWith({
      message: 'Pending Santa Savings case has no staff inbox binding',
      merchantId: '10000000-0000-4000-8000-000000000003',
    });
    expect(eq).toHaveBeenNthCalledWith(1, 'goal_id', malformed.goal_id);
    expect(query.in).toHaveBeenCalledWith('merchant_id', [row.merchant_id]);
    expect(deliverSantaSavingsCase).toHaveBeenCalledOnce();
    expect(claim.eq).toHaveBeenCalledWith(
      'chatwoot_attempted_at',
      row.chatwoot_attempted_at
    );
    expect(update).toHaveBeenLastCalledWith({ chatwoot_conversation_id: 42 });
  });

  it('surfaces an unbound-only queue as unavailable without attempting delivery', async () => {
    vi.stubEnv('CRON_SECRET', 'synthetic-cron-key');
    vi.mocked(getMerchantInboxBindings).mockReturnValue([
      {
        merchantId: '10000000-0000-4000-8000-000000000001',
        accountId: 1,
        inboxId: 2,
        apiAccessToken: 'synthetic-chatwoot-token',
        apiOrigin: 'https://example.invalid',
      },
    ]);
    const query = {
      select: vi.fn().mockReturnThis(),
      not: vi.fn().mockReturnThis(),
      is: vi.fn().mockReturnThis(),
      in: vi.fn().mockReturnThis(),
      order: vi.fn().mockReturnThis(),
      limit: vi.fn((limit: number) =>
        limit === 1
          ? {
              maybeSingle: async () => ({
                data: { merchant_id: '10000000-0000-4000-8000-000000000003' },
                error: null,
              }),
            }
          : Promise.resolve({ data: [], error: null })
      ),
    };
    vi.mocked(createServiceClient).mockReturnValue({
      from: vi.fn().mockReturnValue(query),
    } as unknown as ReturnType<typeof createServiceClient>);

    const response = await GET(
      new Request('https://example.invalid/cron', {
        headers: { Authorization: 'Bearer synthetic-cron-key' },
      })
    );

    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({
      delivered: 0,
      pending: 0,
      failed: 0,
      bindingStatus: 'missing_binding',
    });
    expect(deliverSantaSavingsCase).not.toHaveBeenCalled();
  });
});
