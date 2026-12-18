import { describe, expect, it, vi } from 'vitest';
import { buildProductPageSchemas } from './product-page-schemas';

const mockGenerateStorefrontProductSchema = vi.fn(() => ({
  '@type': 'Product',
}));
const mockGenerateBreadcrumbSchema = vi.fn(() => ({
  '@type': 'BreadcrumbList',
}));
const mockGenerateFAQSchema = vi.fn(() => ({ '@type': 'FAQPage' }));

vi.mock('@/lib/generate-storefront-product-schema', () => ({
  generateStorefrontProductSchema: (...args: unknown[]) =>
    mockGenerateStorefrontProductSchema(...(args as [])),
}));

vi.mock('@/lib/korapay', () => ({
  isKorapayConfigured: () => true,
}));

vi.mock('@/lib/paystack', () => ({
  isPaystackConfigured: () => false,
}));

vi.mock('@/lib/seo-utils', () => ({
  buildStorefrontAcceptedPaymentMethods: () => ['card'],
  generateBreadcrumbSchema: (...args: unknown[]) =>
    mockGenerateBreadcrumbSchema(...(args as [])),
  generateFAQSchema: (...args: unknown[]) =>
    mockGenerateFAQSchema(...(args as [])),
}));

describe('buildProductPageSchemas', () => {
  it('builds product, breadcrumb, and optional FAQ schemas using merchant defaults', () => {
    const result = buildProductPageSchemas({
      baseUrl: 'https://ogabassey.com',
      categoryName: 'Smartphones',
      categorySlug: 'smartphones',
      currency: 'NGN',
      merchant: {
        business_name: 'Ogabassey',
        country: 'NG',
        logo_url: 'https://cdn.example.com/logo.png',
      } as never,
      product: { name: 'Pixel 9' } as never,
      productFaqs: [{ question: 'Warranty?', answer: '1 year' }],
      productUrl: 'https://ogabassey.com/smartphones/pixel-9',
      trustProfile: {} as never,
    });

    expect(result.productSchema).toEqual({ '@type': 'Product' });
    expect(result.breadcrumbSchema).toEqual({ '@type': 'BreadcrumbList' });
    expect(result.faqSchema).toEqual({ '@type': 'FAQPage' });
    expect(mockGenerateBreadcrumbSchema).toHaveBeenCalledWith([
      { name: 'Ogabassey', url: 'https://ogabassey.com' },
      { name: 'Smartphones', url: 'https://ogabassey.com/smartphones' },
      { name: 'Pixel 9', url: 'https://ogabassey.com/smartphones/pixel-9' },
    ]);
  });

  it('omits faqSchema when productFaqs is empty or undefined', () => {
    const result = buildProductPageSchemas({
      baseUrl: 'https://ogabassey.com',
      categoryName: 'Smartphones',
      categorySlug: 'smartphones',
      currency: 'NGN',
      merchant: { business_name: '' } as never,
      product: { name: 'Pixel 9' } as never,
      productUrl: 'https://ogabassey.com/smartphones/pixel-9',
      trustProfile: {} as never,
    });

    expect(result.faqSchema).toBeNull();
    expect(mockGenerateBreadcrumbSchema).toHaveBeenCalledWith([
      { name: 'Home', url: 'https://ogabassey.com' },
      { name: 'Smartphones', url: 'https://ogabassey.com/smartphones' },
      { name: 'Pixel 9', url: 'https://ogabassey.com/smartphones/pixel-9' },
    ]);
  });
});
