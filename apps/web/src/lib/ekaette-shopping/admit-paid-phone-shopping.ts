import { withTimeout } from '@/app/api/chat/route-helpers';
import { checkTenantRateLimit } from '@/lib/tenant-rate-limit';

export function admitPaidPhoneShopping(
  merchantId: string,
  route: 'local' | 'vps' = 'local'
): Promise<boolean> {
  const namespace =
    route === 'vps' ? 'ekaette-web-pilot' : 'ekaette-phone-shopping';
  return withTimeout(
    Promise.all([
      checkTenantRateLimit(`${namespace}:minute`, merchantId, {
        maxRequests: 30,
        windowMs: 60_000,
      }),
      checkTenantRateLimit(`${namespace}:hour`, merchantId, {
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
