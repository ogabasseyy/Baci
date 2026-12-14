import { expect, it } from 'vitest';
import { OGABASSEY_MERCHANT_ID } from '@/config/ogabassey';
import { type FeedProduct, generateGoogleMerchantFeed } from './feed-builder';

const merchant = {
  id: OGABASSEY_MERCHANT_ID,
  slug: 'ogabassey',
  business_name: 'Ogabassey',
};
function render(
  attributes: Record<string, unknown>[],
  pictureCount = attributes.length
) {
  const product: FeedProduct = {
    id: 'phone',
    name: 'Phone',
    price: 10,
    description: 'Phone',
    category: 'Smartphones',
    color: 'Olive',
    stock: 0,
    manage_stock: false,
    variant_model: 'sku_matrix',
    product_key_specs: { ram_gb: 32 },
    variants: attributes.map((attr, i) => ({
      id: String(i),
      attributes: attr,
      price_override: 10,
      condition: 'new',
    })),
  };
  const images = attributes.slice(0, pictureCount).map((_, i) => ({
    variant_id: String(i),
    verified_url: 'https://example.org/phone.jpg',
    verified_format: 'jpeg' as const,
    status: 'verified' as const,
    is_primary: true,
    position: 0,
  }));
  return generateGoogleMerchantFeed(
    [product],
    merchant,
    'https://example.org',
    { phone: images }
  );
}
it('never reintroduces a rejected measurement in a variant label', () => {
  const xml = render([{ ram: '8GB RAM NaN' }, { ram: '16GB RAM Infinity' }]);
  const descriptions = [
    ...xml.matchAll(/<g:description>(.*?)<\/g:description>/gs),
  ].map((m) => m[1]);
  expect(descriptions).toHaveLength(2);
  expect(descriptions[0]).toContain('RAM: 32GB');
  expect(new Set(descriptions).size).toBe(1);
  expect(descriptions.join(' ')).not.toMatch(/8GB RAM|16GB RAM/);
});
it.each([
  'Unknown',
  'N/A',
  '<b>N/A</b>',
])('does not mistake an unpictured %s marker for an explicit colour', (color) => {
  const xml = render([{}, { color }], 1);
  expect(xml).toContain('<g:color>Olive</g:color>');
  expect(xml).toContain('Colour: Olive');
});

it.each([
  { color: 'Unknown', colour: 'Red' },
  { color: 'N/A', color_hex: '#fff' },
  { colour_hex: 'Unknown', colorhex: '#334455' },
])('recognizes a valid alternate finish even when the first alias is unsupported', (attributes) => {
  const xml = render([{}, attributes], 1);
  expect(xml).not.toContain('<g:color>');
});
it('never overrides a valid leading measurement with a conflicting alias', () => {
  const xml = render([
    { ram: '8GB DDR4 RAM', memory: '16GB' },
    { ram: '8GB DDR4 RAM', memory: '32GB' },
  ]);
  const copy = [...xml.matchAll(/<g:description>(.*?)<\/g:description>/gs)].map(
    (m) => m[1]
  );
  expect(copy[0]).toContain('RAM: 8GB DDR4 RAM');
  expect(new Set(copy).size).toBe(1);
});
