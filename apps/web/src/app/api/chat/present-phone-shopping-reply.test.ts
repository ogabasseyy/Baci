import { expect, it } from 'vitest';
import type { ChatProductResult } from '@/ai/chat-product-result';
import { presentPhoneShoppingReply } from './present-phone-shopping-reply';

const product: ChatProductResult = {
  id: '22222222-2222-4222-8222-222222222222',
  name: 'iPhone 16',
  slug: 'iphone-16',
  brand: 'Apple',
  category: 'Phones',
  price: 550000,
  description: null,
  has_variants: true,
  image_url: null,
  manage_stock: true,
  stock: 1,
  status: 'active',
};

it('sends one card for two configurations and keeps an ID for both targets', () => {
  const reply = presentPhoneShoppingReply(
    [
      { line: '128 GB', products: [product] },
      { line: '256 GB', products: [{ ...product, price: 650000 }] },
    ],
    ['The first choice costs less.']
  );
  expect(reply.targetProductIds).toEqual([product.id, product.id]);
  expect(reply.events.flatMap(({ products }) => products)).toMatchObject([
    { id: product.id },
  ]);
  expect(reply.text).toContain(
    '128 GB\n\n256 GB\n\nThe first choice costs less.'
  );
  expect(reply.catalogChecked).toBe(true);
});

it('includes verified sources and surfaces gaps in the technical evidence', () => {
  const source = 'https://support.apple.com/en-us/121029';
  const topic = 'camera specifications';
  const reply = presentPhoneShoppingReply(
    [
      {
        line: '',
        products: [],
        spec: {
          productName: 'iPhone 16',
          topic,
          summary: '48MP Fusion camera.',
          source,
        },
      },
      { line: '', products: [], productName: 'Galaxy S24' },
    ],
    [],
    topic
  );
  expect(reply.verifiedSources).toEqual([source]);
  expect(reply.text).toContain(`48MP Fusion camera.\nSource: ${source}`);
  expect(reply.text).toContain(
    'couldn’t verify camera specifications for Galaxy S24'
  );
  expect(reply.events).toEqual([]);
});

it('reports when every catalog lookup was unavailable', () => {
  const reply = presentPhoneShoppingReply(
    [{ line: 'Please retry.', products: [], catalogUnavailable: true }],
    []
  );
  expect(reply).toMatchObject({
    text: 'Please retry.',
    catalogChecked: false,
    events: [],
    targetProductIds: [],
  });
});
