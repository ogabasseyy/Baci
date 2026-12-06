import { withTimeout } from '@/app/api/chat/route-helpers';
import { checkTenantRateLimit } from '@/lib/tenant-rate-limit';

export function admitPaidPhoneShopping(merchantId: string): Promise<boolean> {
  return withTimeout(
    Promise.all([
      checkTenantRateLimit('ekaette-phone-shopping:minute', merchantId, {
        maxRequests: 30,
        windowMs: 60_000,
      }),
      checkTenantRateLimit('ekaette-phone-shopping:hour', merchantId, {
        maxRequests: 240,
        windowMs: 3_600_000,
      }),
    ]),
    900,
    'Phone shopping budget lookup timed out'
  ).then(
    (verdicts) => verdicts.every((verdict) => verdict === 'allowed'),
    () => false
  );
}
