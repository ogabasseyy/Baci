import { render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { StorefrontMerchantProvider } from '@/hooks/merchant/storefront-merchant-provider';
import { useMerchant } from '@/hooks/merchant/use-merchant';
import type { CachedMerchant } from '@/lib/cached-data';

const mockHeaders = vi.fn();

vi.mock('next/headers', () => ({
  headers: () => mockHeaders(),
}));

vi.mock('@/lib/cached-data', async (importOriginal) => {
  const actual = (await importOriginal()) as Record<string, unknown>;
  return {
    ...actual,
    getCachedStorefrontHomeProducts: vi.fn(() => Promise.resolve([])),
  };
});

vi.mock('@/lib/cached-categories', () => ({
  getStorefrontNavigationCategories: vi.fn(() => Promise.resolve([])),
}));

vi.mock('@/templates/registry', () => ({
  getTemplate: vi.fn(() => null),
  getTemplateIdByBusinessType: vi.fn(() => null),
}));

vi.mock('./resolve-storefront-template', () => ({
  resolveStorefrontTemplateId: vi.fn(() => null),
}));

vi.mock('@/components/analytics/analytics-provider', () => ({
  AnalyticsProvider: () => null,
}));

vi.mock('next/link', () => ({
  default: ({
    children,
    href,
    prefetch: _prefetch,
    ...props
  }: React.AnchorHTMLAttributes<HTMLAnchorElement> & {
    href: string;
    prefetch?: boolean;
  }) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));

const { StorefrontContent } = await import('./storefront-content');

function createMockMerchant(): CachedMerchant {
  return {
    id: 'merchant-1',
    business_name: 'Test Store',
    business_type: 'general',
    email: 'test@example.com',
    phone: '+2341234567',
    logo_url: '',
    brand_colors: undefined,
    country: 'NG',
    pages: undefined,
    slug: 'test-store',
    custom_domain: undefined,
    favicon_svg_url: undefined,
    favicon_png_32_url: undefined,
    favicon_apple_touch_url: undefined,
    social_media: undefined,
    business_address: '',
    is_published: true,
    feature_settings: undefined,
    template_id: '',
    vat_registration_status: undefined,
    vat_rate: undefined,
    hero_slides: undefined,
    mobile_hero_slides: undefined,
    site_title: '',
    site_tagline: '',
    site_description: '',
    payout_currency: 'NGN',
    plan_tier: 'free',
    premium_features: undefined,
  };
}

describe('StorefrontContent SSR merchant context seeding', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('seeds merchant and routing basePath context for generic home templates during SSR', async () => {
    const { resolveStorefrontTemplateId } = await import(
      './resolve-storefront-template'
    );
    const { getTemplate } = await import('@/templates/registry');

    function ContextHome() {
      const { merchant, basePath } = useMerchant();
      return (
        <div>
          <span data-testid="ctx-merchant">{merchant?.slug ?? 'none'}</span>
          <a href={`${basePath || ''}/category/phones`}>Phones</a>
        </div>
      );
    }

    vi.mocked(resolveStorefrontTemplateId).mockReturnValue('gadget-universe');
    vi.mocked(getTemplate).mockReturnValue({
      getComponents: () => Promise.resolve({ Home: ContextHome }),
    } as unknown as ReturnType<typeof getTemplate>);

    mockHeaders.mockResolvedValue(new Headers());
    const pathResult = await StorefrontContent({
      merchant: createMockMerchant(),
    });
    const { unmount } = render(
      <StorefrontMerchantProvider loading shellSnapshot={null} slug="">
        {pathResult as React.ReactElement}
      </StorefrontMerchantProvider>
    );

    expect(screen.getByTestId('ctx-merchant')).toHaveTextContent('test-store');
    expect(screen.getByRole('link', { name: 'Phones' })).toHaveAttribute(
      'href',
      '/test-store/category/phones'
    );
    unmount();

    mockHeaders.mockResolvedValue(
      new Headers([['x-custom-domain', 'store.com']])
    );
    const domainResult = await StorefrontContent({
      merchant: createMockMerchant(),
    });
    render(
      <StorefrontMerchantProvider loading shellSnapshot={null} slug="">
        {domainResult as React.ReactElement}
      </StorefrontMerchantProvider>
    );

    expect(screen.getByRole('link', { name: 'Phones' })).toHaveAttribute(
      'href',
      '/category/phones'
    );
  });
});
