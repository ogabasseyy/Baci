import { afterEach, expect, it, vi } from 'vitest';
import { getMerchantInboxBindings } from '@/lib/chatwoot/merchant-inbox-config';
import { deliverSantaSavingsCase } from '@/lib/chatwoot/santa-savings-review';
import { logger } from '@/lib/logger';
import { GET } from './route';

const queue = vi.hoisted(() => ({
  findUnboundPending: vi.fn(),
  list: vi.fn(),
  rotate: vi.fn(),
  reserve: vi.fn(),
  markDelivered: vi.fn(),
}));
vi.mock('@/lib/chatwoot/santa-savings-review-queue', () => ({
  createSantaSavingsReviewQueue: () => queue,
}));
vi.mock('@/lib/chatwoot/merchant-inbox-config', () => ({
  getMerchantInboxBindings: vi.fn(),
}));
vi.mock('@/lib/chatwoot/santa-savings-review', () => ({
  deliverSantaSavingsCase: vi.fn(),
}));
vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn() } }));
afterEach(() => vi.restoreAllMocks());

const merchantId = '10000000-0000-4000-8000-000000000001';
const goalId = '20000000-0000-4000-8000-000000000001';

it.each([
  {
    outcome: 'binding_mismatch' as const,
    status: 503,
    pending: 0,
    extra: { skipped: 1, bindingStatus: 'missing_binding' },
    warning: {
      message: 'Listed Santa Savings case has no staff inbox binding',
      merchantId,
    },
  },
  {
    outcome: null,
    status: 200,
    pending: 1,
    extra: {},
    warning: { message: 'Santa Savings staff delivery pending', pending: 1 },
  },
  {
    outcome: null,
    listDelayMs: 52_000,
    status: 200,
    pending: 1,
    extra: {},
    warning: { message: 'Santa Savings staff delivery pending', pending: 1 },
  },
])('records delivery outcome $outcome separately', async (scenario) => {
  vi.clearAllMocks();
  queue.findUnboundPending.mockResolvedValue(null);
  queue.rotate.mockResolvedValue(true);
  const clock = vi.spyOn(performance, 'now').mockReturnValue(0);
  queue.list.mockImplementation(async () => {
    clock.mockReturnValue(scenario.listDelayMs ?? 0);
    return {
      data: [
        {
          goal_id: goalId,
          merchant_id: merchantId,
          customer_id: '30000000-0000-4000-8000-000000000001',
          device_name: 'Synthetic device',
          device_price: 1000,
          letter: 'Synthetic private letter',
          good_deed: null,
          verified_amount: 950,
          decision: 'approved',
          chatwoot_attempted_at: null,
        },
      ],
      error: null,
    };
  });
  vi.mocked(getMerchantInboxBindings).mockReturnValue([
    {
      merchantId,
      accountId: 1,
      inboxId: 2,
      apiAccessToken: 'synthetic-chatwoot-token',
      apiOrigin: 'https://example.invalid',
    },
  ]);
  vi.mocked(deliverSantaSavingsCase).mockResolvedValue(scenario.outcome);

  const response = await GET(new Request('https://example.invalid/cron'));

  expect(response.status).toBe(scenario.status);
  expect(await response.json()).toEqual({
    delivered: 0,
    pending: scenario.pending,
    failed: 0,
    ...scenario.extra,
  });
  expect(logger.warn).toHaveBeenCalledExactlyOnceWith(scenario.warning);
  if (scenario.listDelayMs) {
    expect(queue.rotate).not.toHaveBeenCalled();
    expect(deliverSantaSavingsCase).not.toHaveBeenCalled();
  } else {
    expect(queue.rotate).toHaveBeenCalledExactlyOnceWith({
      goalId,
      merchantId,
    });
  }
  expect(queue.markDelivered).not.toHaveBeenCalled();
  expect(queue.reserve).not.toHaveBeenCalled();
});
