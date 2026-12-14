import { expect, it } from 'vitest';
import { OGABASSEY_MERCHANT_ID } from '@/config/ogabassey';
import { generateFacebookCatalogFeed } from '../facebook/feed-builder';
import { type FeedProduct, generateGoogleMerchantFeed } from './feed-builder';

const merchant = {
  id: OGABASSEY_MERCHANT_ID,
  slug: 'ogabassey',
  business_name: 'Ogabassey',
};
const variants = ['PS5', 'Switch 2', 'Xbox'].map((platform, i) => ({
  id: String(i),
  condition: 'new' as const,
  attributes: { platform, source_note: 'private note' },
  price_override: 50,
}));
const game: FeedProduct = {
  id: 'game',
  slug: 'game',
  name: 'Football',
  price: 50,
  description: 'Pick your edition.',
  stock: 0,
  manage_stock: false,
  variant_model: 'sku_matrix',
  variants,
};
const images = {
  game: variants.map(({ id }) => ({
    variant_id: id,
    verified_url: 'https://example.org/game.jpg',
    verified_format: 'jpeg' as const,
    status: 'verified' as const,
    is_primary: true,
    position: 0,
  })),
};
function descriptions(xml: string) {
  return [...xml.matchAll(/<g:description>(.*?)<\/g:description>/gs)].map(
    (m) => m[1]
  );
}
it.each([
  generateGoogleMerchantFeed,
  generateFacebookCatalogFeed,
])('identifies each platform in matching descriptions only for Ogabassey', (build) => {
  const render = (id: string) =>
    descriptions(
      build([game], { ...merchant, id }, 'https://example.org', images)
    );
  expect(render('another-shop')).toEqual(Array(3).fill(game.description));
  expect(render(merchant.id)).toEqual(
    ['PS5', 'Switch 2', 'Xbox'].map((x) => `New, ${x}. Pick your edition.`)
  );
});
it('distinguishes the same RAM and storage by processor and preserves already unique copy', () => {
  const rows = variants.map((v, i) => ({
    ...v,
    attributes: {
      processor: ['i5-1145G7', 'i7-1165G7', 'i5-1145G7'][i],
      ram: i === 2 ? '8GB' : '16GB',
      storage: '512GB',
    },
  }));
  const render = (id: string) =>
    descriptions(
      generateGoogleMerchantFeed(
        [{ ...game, variants: rows }],
        { ...merchant, id },
        'https://example.org',
        images
      )
    );
  const result = render(merchant.id);
  expect(result[0]).toContain('i5-1145G7');
  expect(result[1]).toContain('i7-1165G7');
  expect(result[2]).toBe(render('another-shop')[2]);
});

it('does not give an unspecified finish a sibling colour in details or XML', () => {
  const mixed = {
    ...game,
    color: 'Olive',
    product_key_specs: { available_colors: 'Olive, Fog' },
    variants: variants.map((v, i) => ({
      ...v,
      attributes: i === 0 ? {} : { color: i === 1 ? 'Olive' : 'Fog' },
    })),
  };
  const render = (id: string) =>
    generateGoogleMerchantFeed(
      [mixed],
      { ...merchant, id },
      'https://example.org',
      images
    );
  const rows = render(merchant.id)
    .split('<item>')
    .slice(1)
    .map((x) => x.split('</item>')[0]);
  expect(rows[0]).not.toContain('Olive');
  expect(rows[0]).not.toContain('Fog');
  expect(rows[1]).toContain('<g:color>Olive</g:color>');
  expect(rows[2]).toContain('<g:color>Fog</g:color>');
  expect(descriptions(render('other'))[0]).toContain('Colour: Olive');
});
