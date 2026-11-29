import { render, screen } from '@testing-library/react';
import type React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useMerchant } from '@/hooks/merchant/use-merchant';
import type { CachedMerchant } from '@/lib/cached-data';
import type { TemplateComponents } from '@/templates/registry';
import { renderStorefrontGenericTemplateHome } from './storefront-generic-template-home';

vi.mock('@/components/analytics/analytics-provider', () => ({
  AnalyticsProvider: () => <div data-testid="analytics" />,
}));

const sampleMerchant = {
  id: 'merchant-1',
  business_name: 'Test Store',
  business_type: 'general',
  email: 'test@example.com',
  phone: '+2341234567',
  country: 'NG',
  slug: 'test-store',
  is_published: true,
  template_id: 'gadget-universe',
  payout_currency: 'NGN',
  plan_tier: 'free',
} as unknown as CachedMerchant;

describe('renderStorefrontGenericTemplateHome', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('wraps the resolved generic template Home in StorefrontMerchantProvider', async () => {
    function MockHome() {
      const { basePath, merchant } = useMerchant();
      return (
        <div>
          <span data-testid="merchant-slug">{merchant?.slug}</span>
          <a href={`${basePath || ''}/category/phones`}>Phones</a>
        </div>
      );
    }

    const result = await renderStorefrontGenericTemplateHome({
      categories: [{ name: 'Phones', slug: 'phones' }],
      discoveryLinksSection: <section>Links</section>,
      genericComponentsPromise: Promise.resolve({
        Home: MockHome,
      } as unknown as TemplateComponents),
      homepageSchema: null,
      merchant: sampleMerchant,
      merchantProducts: [],
      onMissingTemplate: vi.fn(),
      onTemplateError: vi.fn(),
      pathPrefix: '/test-store',
      templateId: 'gadget-universe',
    });

    render(result as React.ReactElement);

    expect(screen.getByTestId('merchant-slug')).toHaveTextContent('test-store');
    expect(screen.getByRole('link', { name: 'Phones' })).toHaveAttribute(
      'href',
      '/test-store/category/phones'
    );
    expect(screen.getByTestId('analytics')).toBeInTheDocument();
  });

  it('reports missing templates and returns null so the caller falls back', async () => {
    const onMissingTemplate = vi.fn();

    const result = await renderStorefrontGenericTemplateHome({
      categories: [],
      discoveryLinksSection: null,
      genericComponentsPromise: Promise.resolve(null),
      homepageSchema: null,
      merchant: sampleMerchant,
      merchantProducts: [],
      onMissingTemplate,
      onTemplateError: vi.fn(),
      pathPrefix: '',
      templateId: 'missing-template',
    });

    expect(result).toBeNull();
    expect(onMissingTemplate).toHaveBeenCalledWith({
      merchantId: 'merchant-1',
      merchantTemplateId: 'gadget-universe',
      resolvedTemplateId: 'missing-template',
    });
  });

  it('reports loading failures and returns null gracefully', async () => {
    const onTemplateError = vi.fn();
    vi.spyOn(console, 'error').mockImplementation(() => {});

    const result = await renderStorefrontGenericTemplateHome({
      categories: [],
      discoveryLinksSection: null,
      genericComponentsPromise: Promise.reject(new Error('load failed')),
      homepageSchema: null,
      merchant: sampleMerchant,
      merchantProducts: [],
      onMissingTemplate: vi.fn(),
      onTemplateError,
      pathPrefix: '',
      templateId: 'broken-template',
    });

    expect(result).toBeNull();
    expect(onTemplateError).toHaveBeenCalledWith(
      expect.objectContaining({
        merchantId: 'merchant-1',
        templateId: 'broken-template',
      })
    );
  });
});
