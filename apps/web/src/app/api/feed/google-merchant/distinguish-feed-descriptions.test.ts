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

it('uses normalized keys and numeric sizes without copying supplier prose', () => {
  const options = [
    { ' DisPlay Type ': 'WUXGA Touchscreen', size: 14 },
    { 'display-type': 'FHD Non-Touch', size: 15 },
    { DISPLAY_TYPE: 'check supplier notes', size: 16 },
  ];
  const xml = generateGoogleMerchantFeed(
    [
      {
        ...game,
        variants: variants.map((v, i) => ({ ...v, attributes: options[i] })),
      },
    ],
    merchant,
    'https://example.org',
    images
  );
  expect(descriptions(xml)).toEqual([
    'New, size 14, WUXGA Touchscreen. Pick your edition.',
    'New, size 15, FHD Non-Touch. Pick your edition.',
    'New, size 16. Pick your edition.',
  ]);
});

it.each([
  true,
  false,
])('does not infer a colour from an unpictured sibling with variants enabled %s', (enabled) => {
  const unpictured = {
    ...game,
    color: 'Olive',
    variants: [
      { ...variants[0], id: '0', condition: 'new' as const, attributes: {} },
      {
        ...variants[1],
        id: '1',
        condition: 'new' as const,
        attributes: { color: 'Olive' },
      },
    ],
  };
  const xml = generateGoogleMerchantFeed(
    [unpictured],
    { ...merchant, gmc_variants_enabled: enabled },
    'https://example.org',
    { game: images.game.slice(0, 1) }
  );
  expect(descriptions(xml)).toEqual([game.description]);
  expect(xml).not.toContain('<g:color>');
  expect(xml).toContain('variantId=0');
  expect(xml).not.toContain('variantId=1');
});

it('leaves a partially distinguishable group unchanged when two labels still match', () => {
  const rows = variants.map((v, i) => ({
    ...v,
    attributes: { platform: i === 2 ? 'Xbox' : 'PS5', source_note: String(i) },
  }));
  const xml = generateGoogleMerchantFeed(
    [{ ...game, variants: rows }],
    merchant,
    'https://example.org',
    images
  );
  expect(descriptions(xml)).toEqual(Array(3).fill(game.description));
});

it('uses verified RAM when the base copy omits a distinguishing capacity', () => {
  const rows = variants.map((v, i) => ({
    ...v,
    attributes: {
      platform: i === 2 ? 'Xbox' : 'PS5',
      ram: i === 0 ? '8GB' : '16GB',
    },
  }));
  const xml = generateGoogleMerchantFeed(
    [{ ...game, category: 'Cameras', variants: rows }],
    merchant,
    'https://example.org',
    images
  );
  const copy = descriptions(xml);
  expect(copy[0]).toContain('8GB RAM');
  expect(copy[1]).toContain('16GB RAM');
  expect(new Set(copy).size).toBe(3);
});

it.each([
  'Unknown',
  'N/A',
  'Not specified',
  '<b>N/A</b>',
])('does not inherit a finish for placeholder %s', (placeholder) => {
  const rows = variants.map((v, i) => ({
    ...v,
    attributes: { colour: i === 0 ? placeholder : 'Olive' },
  }));
  const xml = generateGoogleMerchantFeed(
    [
      {
        ...game,
        color: 'Olive',
        product_key_specs: { available_colors: 'Olive, Fog' },
        variants: rows,
      },
    ],
    merchant,
    'https://example.org',
    images
  );
  const first = xml.split('<item>')[1]?.split('</item>')[0];
  expect(first).not.toContain('<g:color>');
  expect(descriptions(xml)[0]).not.toContain('Colour:');
  expect(descriptions(xml)[1]).toContain('Colour: Olive');
});

it.each([
  ['ram', 'storage'],
  ['memory', 'storage_capacity'],
  ['RAM', 'rom'],
])('formats numeric %s and %s consistently with offer details', (memory, storage) => {
  const rows = variants.map((v, i) => ({
    ...v,
    attributes: { [memory]: i === 0 ? 8 : 16, [storage]: i === 2 ? 1024 : 512 },
  }));
  for (const build of [
    generateGoogleMerchantFeed,
    generateFacebookCatalogFeed,
  ]) {
    const xml = build(
      [
        {
          ...game,
          variants: rows,
          product_key_specs: { ram_gb: 32, storage_gb: 128 },
        },
      ],
      merchant,
      'https://example.org',
      images
    );
    const copy = descriptions(xml);
    expect(new Set(copy).size).toBe(3);
    expect(copy[0]).toContain('8GB');
    expect(copy[1]).toContain('16GB');
    expect(copy[2]).toContain('1TB');
    expect(copy.join(' ')).not.toMatch(/32GB|128GB/);
  }
});

it('retries with a numeric memory alias when the leading value is unknown and the category omits RAM', () => {
  const rows = variants.map((v, i) => ({
    ...v,
    attributes: { ram: 'N/A', memory: 8 * (i + 1) },
  }));
  const xml = generateGoogleMerchantFeed(
    [{ ...game, category: 'Cameras', variants: rows }],
    merchant,
    'https://example.org',
    images
  );
  expect(descriptions(xml)).toEqual(
    [8, 16, 24].map((n) => `New, ${n}GB RAM. Pick your edition.`)
  );
});

it('distinguishes public option letters without exposing supplier notes', () => {
  const rows = variants.map((v, i) => ({
    ...v,
    attributes: {
      configuration: ['Option A', 'Option B', 'Option C'][i],
      storage: '512GB',
      ram: '16GB',
    },
  }));
  const result = descriptions(
    generateGoogleMerchantFeed(
      [{ ...game, variants: rows }],
      merchant,
      'https://example.org',
      images
    )
  );
  expect(new Set(result).size).toBe(3);
  for (const [i, letter] of ['A', 'B', 'C'].entries())
    expect(result[i]).toContain(`Option ${letter}`);
});

it.each([
  [
    { warranty: '1-Year' },
    { warranty: '3-Year' },
    '1-year warranty',
    '3-year warranty',
  ],
  [
    { display: '15.6-inch FHD+ 1920x1200 Non-Touch' },
    { display: '15.6-inch UHD+ 3840x2400 Touch' },
    'Non-Touch',
    'Touch',
  ],
] as const)('keeps the laptop option in bounded titles for %o', (a, b, first, second) => {
  const rows = [a, b].map((attrs, i) => ({
    id: String(i),
    condition: 'used' as const,
    price_override: 100,
    attributes: {
      ...attrs,
      color: 'Titan Gray / black carbon-fiber palmrest',
      storage: '1TB SSD',
      ram: '16GB DDR4',
      processor: '10th Gen Intel Core i7',
      graphics: 'NVIDIA Quadro T2000 4GB',
      condition_detail: 'UK Used',
    },
  }));
  const xml = generateGoogleMerchantFeed(
    [{ ...game, name: 'Dell Precision 5550', variants: rows }],
    merchant,
    'https://example.org',
    images
  );
  const titles = Array.from(
    xml.matchAll(/<g:title>(.*?)<\/g:title>/g),
    (match) => match[1]
  );
  expect(titles).toHaveLength(2);
  expect(titles[0]).toContain(first);
  expect(titles[1]).toContain(second);
  for (const value of titles) {
    expect(value.length).toBeLessThanOrEqual(150);
    expect(value.endsWith(' - UK Used')).toBe(true);
  }
});
