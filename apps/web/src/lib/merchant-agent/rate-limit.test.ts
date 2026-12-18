import { beforeEach, describe, expect, it, vi } from 'vitest';

const applyRateLimitMock = vi.fn();

vi.mock('@/lib/rate-limit', () => ({
  applyRateLimit: (...args: unknown[]) => applyRateLimitMock(...args),
}));

import { checkMerchantAgentRateLimit } from './rate-limit';

describe('checkMerchantAgentRateLimit', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('scopes the budget by merchantId:userId on /api/merchant/agent', async () => {
    const expected = {
      allowed: true,
      limit: 25,
      remaining: 24,
      resetTime: 1_700_000_000_000,
    };
    applyRateLimitMock.mockResolvedValue(expected);

    const result = await checkMerchantAgentRateLimit('user-1', 'merchant-1');

    expect(result).toEqual(expected);
    expect(applyRateLimitMock).toHaveBeenCalledWith(
      'merchant-1:user-1',
      '/api/merchant/agent',
      { maxRequests: 25, windowMs: 60_000 }
    );
  });
});
