import { withTimeout } from '@/app/api/chat/route-helpers';
import { checkTenantRateLimit } from '@/lib/tenant-rate-limit';

export function admitPaidPhoneShopping(
  budgetKey: string,
  route: 'local' | 'vps' | 'visitor' = 'local'
): Promise<boolean> {
  const namespace = {
    local: 'ekaette-phone-shopping',
    vps: 'ekaette-web-pilot',
    visitor: 'ekaette-web-visitor',
  }[route];
  return withTimeout(
    Promise.all([
      checkTenantRateLimit(`${namespace}:minute`, budgetKey, {
        maxRequests: route === 'visitor' ? 15 : 30,
        windowMs: 60_000,
      }),
      checkTenantRateLimit(`${namespace}:hour`, budgetKey, {
        maxRequests: route === 'visitor' ? 60 : 240,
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
