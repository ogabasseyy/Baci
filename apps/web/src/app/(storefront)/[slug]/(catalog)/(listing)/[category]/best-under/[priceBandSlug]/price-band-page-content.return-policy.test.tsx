import { render } from '@testing-library/react';
import type { ReactElement } from 'react';
import { describe, expect, it, vi } from 'vitest';

vi.mock(
  '@/app/(storefront)/[slug]/(catalog)/(listing)/products/product-index-card',
  () => ({
    ProductIndexCard: ({ product }: { product: { name: string } }) => (
      <div>{product.name}</div>
    ),
  })
);

vi.mock('@/lib/sanitize-json-ld', () => ({
  safeJsonLdStringify: (value: unknown) => JSON.stringify(value),
}));

describe('PriceBandPageContent Offer.hasMerchantReturnPolicy JSON-LD', () => {
  it('attaches hasMerchantReturnPolicy onto best-under ItemList Offer nodes from merchant trustProfile', async () => {
    const { PriceBandPageContent } = await import('./price-band-page-content');

    const { container } = render(
      (await PriceBandPageContent({
        page: {
          merchant: { slug: 'ogabassey', country: 'NG' },
          canonicalUrl:
            'https://ogabassey.com/smartphones/best-under/under-500k',
          metaTitle: 'Best Smartphones Under ₦500,000 | Ogabassey',
          metaDescription: 'Compare smartphones under ₦500,000.',
          heading: 'Best Smartphones Under ₦500,000',
          intro: 'Top options below ₦500,000.',
          breadcrumbItems: [
            { name: 'Ogabassey', url: 'https://ogabassey.com' },
            { name: 'Smartphones', url: 'https://ogabassey.com/smartphones' },
          ],
          products: [
            {
              id: 'product-c',
              slug: 'galaxy-a56',
              name: 'Galaxy A56',
              category: 'Smartphones',
              category_slug: 'smartphones',
              brand: 'Samsung',
              price: 480_000,
              stock: 12,
              manage_stock: true,
              availability: 'InStock',
              image: 'https://cdn.example.com/a56.jpg',
              description: 'Best midrange pick',
              condition: 'New',
              has_condition_offers: false,
            },
          ],
          guideLinks: [],
          isIndexable: true,
          pathPrefix: '',
          payoutCurrency: 'NGN',
        } as unknown as NonNullable<
          Parameters<typeof PriceBandPageContent>[0]['page']
        >,
      })) as ReactElement
    );

    const schemaScripts = container.querySelectorAll(
      'script[type="application/ld+json"]'
    );
    expect(schemaScripts).toHaveLength(2);
    const itemList = JSON.parse(schemaScripts[1]?.textContent ?? '{}') as {
      '@type': string;
      itemListElement: Array<{
        item: {
          offers: {
            '@type': string;
            hasMerchantReturnPolicy?: Record<string, unknown>;
          };
        };
      }>;
    };
    expect(itemList['@type']).toBe('ItemList');
    expect(itemList.itemListElement[0]?.item.offers).toMatchObject({
      '@type': 'Offer',
      hasMerchantReturnPolicy: {
        '@type': 'MerchantReturnPolicy',
        applicableCountry: 'NG',
        merchantReturnDays: 14,
        returnFees: 'https://schema.org/FreeReturn',
        returnMethod: 'https://schema.org/ReturnInStore',
      },
    });
  });
});
