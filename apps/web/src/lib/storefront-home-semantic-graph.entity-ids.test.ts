import { describe, expect, it } from 'vitest';
import { ogabasseyStaticHomepageSchema } from '@/app/(storefront)/ogabassey/ogabassey-home-static-shell-head';
import type { Product } from '@/lib/products';
import { buildStorefrontHomeSemanticGraph } from './storefront-home-semantic-graph';

function makeProduct(overrides: Partial<Product> = {}): Product {
  return {
    id: 'iphone-17',
    name: 'iPhone 17 Pro Max',
    description: 'Apple flagship phone.',
    status: 'active',
    price: 2500000,
    manage_stock: false,
    stock: 0,
    image: '',
    imageLarge: '',
    imageHint: 'iPhone 17 Pro Max',
    brand: 'Apple',
    gtin: '',
    mpn: '',
    slug: 'iphone-17-pro-max',
    category: 'Smartphones',
    category_slug: 'smartphones',
    ...overrides,
  };
}

const identityGraph = {
  '@context': 'https://schema.org',
  '@graph': [
    {
      '@type': 'OnlineStore',
      name: 'OgaBassey',
      url: 'https://ogabassey.com',
    },
    {
      '@type': 'Store',
      name: 'OgaBassey Ikeja',
      url: 'https://ogabassey.com',
    },
    {
      '@type': 'WebSite',
      name: 'OgaBassey',
      url: 'https://ogabassey.com',
    },
  ],
};

const collectionSchema = {
  '@context': 'https://schema.org',
  '@type': 'CollectionPage',
  name: 'OgaBassey featured products',
  url: 'https://ogabassey.com',
  mainEntity: {
    '@type': 'ItemList',
    numberOfItems: 1,
    itemListElement: [
      {
        '@type': 'ListItem',
        position: 1,
        item: {
          '@type': 'Product',
          name: 'iPhone 17 Pro Max',
        },
      },
    ],
  },
};

describe('buildStorefrontHomeSemanticGraph entity IDs', () => {
  it('links ogabasseyStaticHomepageSchema entity IDs without colliding with CollectionPage or duplicating WebSite', () => {
    expect(ogabasseyStaticHomepageSchema['@id']).toBe(
      'https://ogabassey.com/#webpage'
    );
    expect(ogabasseyStaticHomepageSchema.isPartOf).toEqual({
      '@id': 'https://ogabassey.com/#website',
    });
    expect(ogabasseyStaticHomepageSchema.mainEntity).toEqual({
      '@id': 'https://ogabassey.com/#homepage',
    });
    expect(ogabasseyStaticHomepageSchema.about['@id']).toBe(
      'https://ogabassey.com/#online-store'
    );
    expect(ogabasseyStaticHomepageSchema['@id']).not.toContain('//#');
    expect(ogabasseyStaticHomepageSchema.isPartOf['@id']).not.toContain('//#');
    expect(ogabasseyStaticHomepageSchema.about['@id']).not.toContain('//#');

    const schema = buildStorefrontHomeSemanticGraph({
      baseUrl: 'https://ogabassey.com',
      blogEnabled: true,
      categories: [{ name: 'Smartphones', slug: 'smartphones' }],
      collectionSchema,
      description: 'Shop gadgets in Nigeria.',
      identityGraph,
      merchantName: 'OgaBassey',
      products: [makeProduct()],
    });

    const graph = schema['@graph'];
    const dynamicHomepage = graph.find(
      (node) => node['@id'] === 'https://ogabassey.com/#homepage'
    );
    const dynamicWebsite = graph.find((node) => node['@type'] === 'WebSite');
    const dynamicOnlineStore = graph.find(
      (node) => node['@type'] === 'OnlineStore'
    );

    expect(ogabasseyStaticHomepageSchema['@id']).not.toBe(
      dynamicHomepage?.['@id']
    );
    expect(ogabasseyStaticHomepageSchema.mainEntity['@id']).toBe(
      dynamicHomepage?.['@id']
    );
    expect(ogabasseyStaticHomepageSchema.isPartOf['@id']).toBe(
      dynamicWebsite?.['@id']
    );
    expect(ogabasseyStaticHomepageSchema.about['@id']).toBe(
      dynamicOnlineStore?.['@id']
    );
  });

  it('emits only 1 node with @type: Blog and 1 set of about topics on #homepage', () => {
    const schema = buildStorefrontHomeSemanticGraph({
      baseUrl: 'https://ogabassey.com',
      blogEnabled: true,
      categories: [
        { name: 'Smartphones', slug: 'smartphones' },
        { name: 'Laptops', slug: 'laptops' },
      ],
      collectionSchema,
      description: 'Shop gadgets in Nigeria.',
      identityGraph,
      merchantName: 'OgaBassey',
      products: [makeProduct()],
      topicalFocus: 'phones, laptops, gaming devices, and accessories',
    });

    const graph = schema['@graph'];
    const blogNodes = graph.filter((node) => node['@type'] === 'Blog');
    expect(blogNodes).toHaveLength(1);
    expect(blogNodes[0]['@id']).toBe('https://ogabassey.com/blog#blog');
    expect(blogNodes[0]).not.toHaveProperty('about');

    const nodesWithAbout = graph.filter(
      (node) => 'about' in node && Boolean(node.about)
    );
    expect(nodesWithAbout).toHaveLength(1);
    expect(nodesWithAbout[0]['@id']).toBe('https://ogabassey.com/#homepage');
  });

  it('uses @id-only references in navigation for categories and blog matching category hubs and blog node', () => {
    const schema = buildStorefrontHomeSemanticGraph({
      baseUrl: 'https://ogabassey.com',
      blogEnabled: true,
      categories: [{ name: 'Smartphones', slug: 'smartphones' }],
      collectionSchema,
      description: 'Shop gadgets in Nigeria.',
      identityGraph,
      merchantName: 'OgaBassey',
      products: [makeProduct()],
    });

    const graph = schema['@graph'];
    const navigation = graph.find(
      (node) => node['@type'] === 'SiteNavigationElement'
    ) as unknown as {
      hasPart: Record<string, unknown>[];
    };
    const categoryHubs = graph.find(
      (node) => node['@id'] === 'https://ogabassey.com/#category-hubs'
    ) as unknown as {
      itemListElement: Array<{
        item: { '@id': string; url: string; name: string };
      }>;
    };

    const navProducts = navigation.hasPart.find(
      (entry) => entry.url === 'https://ogabassey.com/products'
    );
    expect(navProducts).toMatchObject({
      '@id': 'https://ogabassey.com/products#collection',
      '@type': 'CollectionPage',
      name: 'All products',
      url: 'https://ogabassey.com/products',
    });

    const navCategory = navigation.hasPart.find(
      (entry) => entry['@id'] === 'https://ogabassey.com/smartphones#collection'
    );
    expect(navCategory).toEqual({
      '@id': categoryHubs.itemListElement[0].item['@id'],
    });

    const navBlog = navigation.hasPart.find(
      (entry) => entry['@id'] === 'https://ogabassey.com/blog#blog'
    );
    expect(navBlog).toEqual({
      '@id': 'https://ogabassey.com/blog#blog',
    });
  });

  it('emits zero duplicate @id entity definitions across static shell and dynamic home graph', () => {
    const categories = Array.from({ length: 14 }, (_, idx) => ({
      name: idx === 0 ? 'Products' : `Category ${idx + 1}`,
      slug: idx === 0 ? 'products' : `category-${idx + 1}`,
    }));
    const schema = buildStorefrontHomeSemanticGraph({
      baseUrl: 'https://ogabassey.com',
      blogEnabled: true,
      categories,
      collectionSchema,
      description: 'Shop gadgets in Nigeria.',
      identityGraph,
      merchantName: 'OgaBassey',
      products: [makeProduct()],
    });

    const definitionCounts = new Map<string, number>();
    const visit = (value: unknown) => {
      if (Array.isArray(value)) {
        for (const item of value) visit(item);
        return;
      }
      if (!value || typeof value !== 'object') {
        return;
      }
      const record = value as Record<string, unknown>;
      const id = record['@id'];
      const keys = Object.keys(record);
      // Objects with only @id are JSON-LD references; any object adding
      // attributes beyond @id defines/redefines that entity.
      if (typeof id === 'string' && keys.some((key) => key !== '@id')) {
        definitionCounts.set(id, (definitionCounts.get(id) ?? 0) + 1);
      }
      for (const child of Object.values(record)) {
        visit(child);
      }
    };

    visit(ogabasseyStaticHomepageSchema);
    visit(schema);

    const duplicates = [...definitionCounts.entries()].filter(
      ([, count]) => count > 1
    );
    expect(duplicates).toEqual([]);

    const definedIds = new Set(definitionCounts.keys());
    const danglingRefs: string[] = [];
    const checkRefs = (value: unknown) => {
      if (Array.isArray(value)) {
        for (const item of value) checkRefs(item);
        return;
      }
      if (!value || typeof value !== 'object') return;
      const record = value as Record<string, unknown>;
      const id = record['@id'];
      const keys = Object.keys(record);
      if (typeof id === 'string' && keys.length === 1 && !definedIds.has(id)) {
        danglingRefs.push(id);
      }
      for (const child of Object.values(record)) checkRefs(child);
    };
    checkRefs(ogabasseyStaticHomepageSchema);
    checkRefs(schema);
    expect(danglingRefs).toEqual([]);
  });
});
