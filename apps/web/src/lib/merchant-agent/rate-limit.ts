import { applyRateLimit, type RateLimitResult } from '@/lib/rate-limit';

/** Per-user + merchant budget for Merchant Agent streaming & action routes. */
export function checkMerchantAgentRateLimit(
  userId: string,
  merchantId: string
): Promise<RateLimitResult> {
  return applyRateLimit(`${merchantId}:${userId}`, '/api/merchant/agent', {
    maxRequests: 25,
    windowMs: 60_000,
  });
}
