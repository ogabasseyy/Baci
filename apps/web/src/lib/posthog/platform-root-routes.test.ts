import { describe, expect, it } from 'vitest';
import { isCheckoutPathname } from '@/lib/posthog/checkout-path';
import { PLATFORM_ROOT_ROUTE_SEGMENTS } from '@/lib/posthog/platform-root-routes';

describe('PLATFORM_ROOT_ROUTE_SEGMENTS', () => {
  it('lists the platform surfaces that hold accounts or merchant data', () => {
    expect([...PLATFORM_ROOT_ROUTE_SEGMENTS]).toEqual(
      expect.arrayContaining([
        'api',
        'auth',
        'blog',
        'builder',
        'checkout',
        'dashboard',
        'invite',
        'login',
        'onboarding',
        'signup',
        'staff',
      ])
    );
  });

  it('never lets a platform segment turn on checkout recording as a merchant slug', () => {
    const readAsMerchantSlug = [...PLATFORM_ROOT_ROUTE_SEGMENTS]
      .filter((segment) => segment !== '' && segment !== 'checkout')
      .filter((segment) =>
        isCheckoutPathname(`/${segment}/checkout`, {
          hostname: 'usebaci.com',
        })
      );

    expect(readAsMerchantSlug).toEqual([]);
  });

  it('leaves a real merchant slug recordable on the platform host', () => {
    expect(
      isCheckoutPathname('/ogabassey/checkout', { hostname: 'usebaci.com' })
    ).toBe(true);
  });
});
