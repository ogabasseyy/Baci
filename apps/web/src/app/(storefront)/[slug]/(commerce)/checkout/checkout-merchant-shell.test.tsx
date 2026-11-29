import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { StorefrontMerchantProvider } from '@/hooks/merchant/storefront-merchant-provider';
import { useMerchantSafe } from '@/hooks/use-merchant-client';
import type { CachedMerchant } from '@/lib/cached-data';
import { CheckoutMerchantShell } from './checkout-merchant-shell';

const sampleMerchant = {
  id: 'merchant-1',
  business_name: 'OgaBassey',
  business_type: 'electronics',
  email: 'hello@ogabassey.com',
  phone: '+2341234567',
  country: 'NG',
  slug: 'ogabassey',
  custom_domain: 'ogabassey.com',
  is_published: true,
  template_id: 'ogabassey',
  payout_currency: 'NGN',
  plan_tier: 'pro',
} as unknown as CachedMerchant;

function CheckoutMerchantProbe() {
  const ctx = useMerchantSafe();
  return (
    <div data-testid="checkout-merchant-probe">
      {ctx?.merchant?.slug ?? 'pending'}:{String(ctx?.loading)}:
      {ctx?.routingMode}:{ctx?.basePath}
    </div>
  );
}

describe('CheckoutMerchantShell', () => {
  it('seeds path-routed merchant identity inside an unhydrated root shell', () => {
    render(
      <StorefrontMerchantProvider loading shellSnapshot={null} slug="">
        <CheckoutMerchantShell merchant={sampleMerchant} storeSlug="ogabassey">
          <CheckoutMerchantProbe />
        </CheckoutMerchantShell>
      </StorefrontMerchantProvider>
    );

    expect(screen.getByTestId('checkout-merchant-probe')).toHaveTextContent(
      'ogabassey:false:path:/ogabassey'
    );
  });

  it.each([
    'ogabassey.com',
    'ogabassey.usebaci.com',
  ])('seeds domain-routed merchant identity for %s', (domainSlug) => {
    render(
      <StorefrontMerchantProvider loading shellSnapshot={null} slug="">
        <CheckoutMerchantShell merchant={sampleMerchant} storeSlug={domainSlug}>
          <CheckoutMerchantProbe />
        </CheckoutMerchantShell>
      </StorefrontMerchantProvider>
    );

    expect(screen.getByTestId('checkout-merchant-probe')).toHaveTextContent(
      'ogabassey:false:domain:'
    );
  });
});
