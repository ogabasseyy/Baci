import { render, screen } from '@testing-library/react';
import type { ReactElement } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  getCachedStorefrontHomeProducts,
  getCachedStorefrontLaunchProducts,
} from '@/lib/cached-data';
import { getCachedStorefrontProductsBySlugs } from '@/lib/cached-storefront-products-by-slugs';
import {
  createSectionProduct,
  mockSectionMerchant,
  resolveSectionDiscovery,
} from './ogabassey-home-section.test-fixtures';

vi.mock('@/lib/cached-data', async (importOriginal) => {
  const actual = (await importOriginal()) as Record<string, unknown>;
  return {
    ...actual,
    getCachedStorefrontHomeProducts: vi.fn(() => Promise.resolve([])),
    getCachedStorefrontLaunchProducts: vi.fn(() => Promise.resolve([])),
  };
});

vi.mock('@/lib/cached-storefront-products-by-slugs', () => ({
  getCachedStorefrontProductsBySlugs: vi.fn(() => Promise.resolve([])),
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

describe('OgabasseyHomeDiscoverySection', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(getCachedStorefrontHomeProducts).mockResolvedValue([]);
    vi.mocked(getCachedStorefrontLaunchProducts).mockResolvedValue([]);
    vi.mocked(getCachedStorefrontProductsBySlugs).mockResolvedValue([]);
  });

  it('renders category discovery links with the route prefix', async () => {
    const result = await resolveSectionDiscovery({});

    render(result as ReactElement);

    expect(screen.getByRole('link', { name: 'Smartphones' })).toHaveAttribute(
      'href',
      '/ogabassey/smartphones'
    );
  });

  it('keeps discovery links for products whose slugs are generated from names', async () => {
    const result = await resolveSectionDiscovery({
      products: [
        createSectionProduct({
          id: 'product-slugless',
          name: 'Galaxy Fold 8',
          slug: '',
        }),
      ],
    });

    render(result as ReactElement);

    expect(screen.getByRole('link', { name: 'Galaxy Fold 8' })).toHaveAttribute(
      'href',
      '/ogabassey/smartphones/galaxy-fold-8'
    );
  });

  it('skips the first 8 products for discovery links when > 8 products exist to avoid grid duplication', async () => {
    const products = Array.from({ length: 12 }, (_, i) =>
      createSectionProduct({
        id: `prod-${i + 1}`,
        name: `Device ${i + 1}`,
        slug: `device-${i + 1}`,
      })
    );

    const result = await resolveSectionDiscovery({ products });
    render(result as ReactElement);

    // First 8 should NOT be in the featured discovery links
    expect(
      screen.queryByRole('link', { name: 'Device 1' })
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole('link', { name: 'Device 8' })
    ).not.toBeInTheDocument();

    // Products 9..12 SHOULD be present
    expect(screen.getByRole('link', { name: 'Device 9' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Device 12' })).toBeInTheDocument();
  });

  it('falls back to all products when products length <= 8', async () => {
    const products = Array.from({ length: 5 }, (_, i) =>
      createSectionProduct({
        id: `prod-${i + 1}`,
        name: `Short Device ${i + 1}`,
        slug: `short-device-${i + 1}`,
      })
    );

    const result = await resolveSectionDiscovery({ products });
    render(result as ReactElement);

    expect(
      screen.getByRole('link', { name: 'Short Device 1' })
    ).toBeInTheDocument();
    expect(
      screen.getByRole('link', { name: 'Short Device 5' })
    ).toBeInTheDocument();
  });

  it('emits raw parsable JSON-LD scripts', async () => {
    const result = await resolveSectionDiscovery({
      products: [createSectionProduct()],
    });

    const { container } = render(result as ReactElement);
    const scripts = container.querySelectorAll(
      'script[type="application/ld+json"]'
    );

    expect(scripts).toHaveLength(1);
    for (const script of scripts) {
      expect(script.innerHTML).not.toContain('&amp;');
      expect(() => JSON.parse(script.innerHTML || '')).not.toThrow();
    }

    const schema = JSON.parse(scripts[0]?.innerHTML || '{}') as {
      '@graph': Record<string, unknown>[];
    };

    expect(schema['@graph']).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          '@id': 'https://ogabassey.com/#online-store',
          '@type': 'OnlineStore',
        }),
        expect.objectContaining({
          '@id': 'https://ogabassey.com/#homepage',
          '@type': 'CollectionPage',
          mainEntity: expect.objectContaining({
            '@id': 'https://ogabassey.com/#featured-products',
            '@type': 'ItemList',
          }),
        }),
        expect.objectContaining({
          '@id': 'https://ogabassey.com/#category-hubs',
          '@type': 'ItemList',
        }),
        expect.objectContaining({
          '@id': 'https://ogabassey.com/#site-navigation',
          '@type': 'SiteNavigationElement',
        }),
      ])
    );
  });

  it('prepends targeted pinned launch products into the home ItemList even when they fall outside the recent window', async () => {
    // Recent window: 8 products, none of them the pinned launch device.
    const windowProducts = Array.from({ length: 8 }, (_, index) =>
      createSectionProduct({
        id: `recent-${index}`,
        name: `Recent ${index}`,
        slug: `recent-${index}`,
      })
    );
    // The targeted by-slug fetch returns the pin that is absent from the window.
    // A real pinned product carries an image, so it survives the renderable
    // filter and is prepended into the launch set + schema.
    vi.mocked(getCachedStorefrontProductsBySlugs).mockResolvedValue([
      createSectionProduct({
        id: 'a27',
        name: 'Samsung Galaxy A27 5G Preorder',
        slug: 'samsung-galaxy-a27-5g',
        category: 'Smartphones',
        images: ['https://cdn.ogabassey.com/products/a27.avif'],
      }),
    ]);

    const result = await resolveSectionDiscovery({ products: windowProducts });

    const { container } = render(result as ReactElement);
    const script = container.querySelector(
      'script[type="application/ld+json"]'
    );
    const json = script?.innerHTML || '{}';

    // The pin made it into the schema even though it was never in the recent
    // window — proof the deterministic pinned fetch is wired into the ItemList.
    expect(json).toContain('samsung-galaxy-a27-5g');

    const schema = JSON.parse(json) as { '@graph': Record<string, unknown>[] };
    const collectionPage = schema['@graph'].find(
      (node) => node['@type'] === 'CollectionPage'
    ) as { mainEntity?: { itemListElement?: unknown[] } } | undefined;
    const elements = collectionPage?.mainEntity?.itemListElement ?? [];
    // Pinned-first: the A27 leads the featured-products ItemList.
    expect(JSON.stringify(elements[0])).toContain('samsung-galaxy-a27-5g');
  });

  it('emits OutOfStock for a managed, sold-out launch product (inventory survives the dedupe)', async () => {
    // The same out-of-stock product is both a launch pin (display-shaped, no
    // inventory) and in the recent window (template-shaped, has inventory). The
    // launch copy wins the slug dedupe, so without restoring inventory the schema
    // would wrongly emit InStock.
    const soldOut = createSectionProduct({
      id: 'a27',
      name: 'Samsung Galaxy A27 5G',
      slug: 'samsung-galaxy-a27-5g',
      category: 'Smartphones',
      images: ['https://cdn.ogabassey.com/products/a27.avif'],
      manage_stock: true,
      stock_quantity: 0,
      stock: 0,
    });
    vi.mocked(getCachedStorefrontProductsBySlugs).mockResolvedValue([soldOut]);

    const result = await resolveSectionDiscovery({ products: [soldOut] });

    const { container } = render(result as ReactElement);
    const json =
      container.querySelector('script[type="application/ld+json"]')
        ?.innerHTML || '{}';
    const schema = JSON.parse(json) as { '@graph': Record<string, unknown>[] };
    const collectionPage = schema['@graph'].find(
      (node) => node['@type'] === 'CollectionPage'
    ) as { mainEntity?: { itemListElement?: unknown[] } } | undefined;
    const element = (collectionPage?.mainEntity?.itemListElement ?? []).find(
      (node) => JSON.stringify(node).includes('samsung-galaxy-a27-5g')
    );

    expect(JSON.stringify(element)).toContain('OutOfStock');
    expect(JSON.stringify(element)).not.toContain('InStock');
  });

  it('prioritizes in-stock products ahead of out-of-stock products in #featured-products ItemList', async () => {
    const soldOutLead = createSectionProduct({
      id: 'sold-out-1',
      name: 'Sold Out Launch Phone',
      slug: 'sold-out-launch-phone',
      manage_stock: true,
      stock_quantity: 0,
      stock: 0,
    });
    const inStockPhone = createSectionProduct({
      id: 'in-stock-1',
      name: 'In Stock Flagship Phone',
      slug: 'in-stock-flagship-phone',
      manage_stock: true,
      stock_quantity: 6,
      stock: 6,
    });
    vi.mocked(getCachedStorefrontProductsBySlugs).mockResolvedValue([
      soldOutLead,
    ]);

    const result = await resolveSectionDiscovery({
      products: [soldOutLead, inStockPhone],
    });

    const { container } = render(result as ReactElement);
    const json =
      container.querySelector('script[type="application/ld+json"]')
        ?.innerHTML || '{}';
    const schema = JSON.parse(json) as { '@graph': Record<string, unknown>[] };
    const collectionPage = schema['@graph'].find(
      (node) => node['@type'] === 'CollectionPage'
    ) as
      | {
          mainEntity?: {
            itemListElement?: Array<{
              position: number;
              item: { name: string; offers: { availability: string } };
            }>;
          };
        }
      | undefined;
    const elements = collectionPage?.mainEntity?.itemListElement ?? [];

    expect(elements[0]?.position).toBe(1);
    expect(elements[0]?.item.name).toBe('In Stock Flagship Phone');
    expect(elements[0]?.item.offers.availability).toBe(
      'https://schema.org/InStock'
    );
    expect(elements[1]?.position).toBe(2);
    expect(elements[1]?.item.name).toBe('Sold Out Launch Phone');
    expect(elements[1]?.item.offers.availability).toBe(
      'https://schema.org/OutOfStock'
    );
  });

  it('includes the blog hub in the semantic graph only when the visible blog link is enabled', async () => {
    const result = await resolveSectionDiscovery({
      merchant: {
        ...mockSectionMerchant,
        feature_settings: {
          ...mockSectionMerchant.feature_settings,
          blog_enabled: true,
        },
      },
      pathPrefix: '',
      products: [createSectionProduct()],
    });

    const { container } = render(result as ReactElement);
    const schemaScript = container.querySelector(
      'script[type="application/ld+json"]'
    );
    const schema = JSON.parse(schemaScript?.innerHTML || '{}') as {
      '@graph': Record<string, unknown>[];
    };

    expect(screen.getByRole('link', { name: 'Blog' })).toHaveAttribute(
      'href',
      '/blog'
    );
    expect(schema['@graph']).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          '@id': 'https://ogabassey.com/blog#blog',
          '@type': 'Blog',
        }),
      ])
    );
  });

  it('degrades to grid-only schema coverage when the launch feed fails', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.mocked(getCachedStorefrontLaunchProducts).mockRejectedValue(
      new Error('launch feed down')
    );

    const result = await resolveSectionDiscovery({
      products: [createSectionProduct()],
    });

    const { container } = render(result as ReactElement);

    // The launch products are JSON-LD-only; a feed failure must not take down
    // the discovery section — the recent-window product still schemas.
    expect(
      screen.getByRole('link', { name: 'iPhone 17 Pro Max' })
    ).toHaveAttribute('href', '/ogabassey/smartphones/iphone-17-pro-max');
    const json =
      container.querySelector('script[type="application/ld+json"]')
        ?.innerHTML || '{}';
    expect(json).toContain('iphone-17-pro-max');
  });
});
