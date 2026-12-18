import { render, screen } from '@testing-library/react';
import type React from 'react';
import { describe, expect, it, vi } from 'vitest';
import { useMerchant } from '@/hooks/merchant/use-merchant';
import type { CachedMerchant } from '@/lib/cached-data';
import { renderStorefrontFallbackHome } from './storefront-fallback-home';

vi.mock('@/components/ui/skeletons', () => ({
  StorefrontPageSkeleton: () => <div data-testid="page-skeleton" />,
}));

vi.mock('./storefront-wrapper', () => ({
  StorefrontWrapper: ({ fallback }: { fallback: React.ReactNode }) => {
    const { basePath, merchant } = useMerchant();
    return (
      <div data-testid="fallback-wrapper">
        {merchant?.slug}:{basePath}
        {fallback}
      </div>
    );
  },
}));

const sampleMerchant = {
  id: 'merchant-1',
  business_name: 'Fallback Store',
  business_type: 'general',
  email: 'test@example.com',
  phone: '+2341234567',
  country: 'NG',
  slug: 'fallback-store',
  is_published: true,
  template_id: '',
  payout_currency: 'NGN',
  plan_tier: 'free',
} as unknown as CachedMerchant;

describe('renderStorefrontFallbackHome', () => {
  it('seeds merchant slug and domain-vs-path routing into StorefrontMerchantProvider', async () => {
    const pathTree = await renderStorefrontFallbackHome({
      categories: [],
      discoveryLinksSection: null,
      homepageSchema: null,
      merchant: sampleMerchant,
      merchantProducts: [],
      pathPrefix: '/fallback-store',
    });

    const { unmount } = render(pathTree as React.ReactElement);
    expect(screen.getByTestId('fallback-wrapper')).toContainElement(
      screen.getByTestId('page-skeleton')
    );
    expect(screen.getByTestId('fallback-wrapper')).toHaveTextContent(
      'fallback-store:/fallback-store'
    );
    unmount();

    const domainTree = await renderStorefrontFallbackHome({
      categories: [],
      discoveryLinksSection: null,
      homepageSchema: null,
      merchant: sampleMerchant,
      merchantProducts: [],
      pathPrefix: '',
    });

    render(domainTree as React.ReactElement);
    expect(screen.getByTestId('fallback-wrapper')).toHaveTextContent(
      'fallback-store:'
    );
  });
});
