import { describe, expect, it } from 'vitest';
import { STOREFRONT_METADATA_CACHE_BUCKET_QUERY_PARAM as bucket } from '@/config/storefront-metadata-cache-bots';
import type { ProductVariant } from '@/lib/products';
import { verifiedFeedVariantId } from './verified-feed-variant-id';

const variant: ProductVariant = {
  id: 'sku-1',
  product_id: 'product',
  merchant_id: 'merchant',
  condition: 'used',
  attributes: { color: 'Rose Gold', storage: '512GB' },
  stock_quantity: 1,
};
const selection = { variantId: variant.id, condition: 'used' };
const feed = { ...selection, ...variant.attributes };

describe('verifiedFeedVariantId', () => {
  it('requires at least one matching axis even after the proxy rewrite', () => {
    expect(
      verifiedFeedVariantId({ ...selection, color: 'Rose Gold' }, variant)
    ).toBe(variant.id);
    expect(
      verifiedFeedVariantId({ ...selection, [bucket]: 'streaming' }, variant)
    ).toBeUndefined();
  });

  it.each([
    'streaming',
    'metadata-blocking',
  ])('accepts the %s rewrite without relaxing attribute checks', (mode) => {
    const rewritten = { ...feed, [bucket]: mode };
    expect(verifiedFeedVariantId(rewritten, variant)).toBe(variant.id);
    expect(
      verifiedFeedVariantId({ ...rewritten, storage: '128GB' }, variant)
    ).toBeUndefined();
  });

  it('matches the canonical feed axes and trimmed values for an aliased SKU', () => {
    const sku = {
      ...variant,
      attributes: {
        ' Colour ': ' Rose Gold ',
        ColourHex: ' #FCD ',
        'SIM-Type': ' Dual ',
        Storage: ' 512GB ',
      },
    };
    const params = { ...feed, color_hex: '#FCD', sim_type: 'Dual' };
    expect(verifiedFeedVariantId(params, sku)).toBe(variant.id);
    expect(
      verifiedFeedVariantId({ ...params, color: 'Black' }, sku)
    ).toBeUndefined();
    expect(
      verifiedFeedVariantId({ ...params, color_hex: '#FFF' }, sku)
    ).toBeUndefined();
  });

  it.each([
    ['refurbished', true],
    ['open_box', true],
    ['new', false],
    ['used', false],
    ['unknown', false],
    ['Open Box', false],
  ] as const)('checks feed condition %s against a normalized open box SKU', (condition, valid) => {
    const sku = { ...variant, condition: 'open_box' as const };
    expect(verifiedFeedVariantId({ ...feed, condition }, sku)).toBe(
      valid ? variant.id : undefined
    );
  });

  it('rejects a missing or unconditioned SKU', () => {
    expect(verifiedFeedVariantId(feed, undefined)).toBeUndefined();
    expect(
      verifiedFeedVariantId(feed, { ...variant, condition: undefined })
    ).toBeUndefined();
  });

  it.each([
    { variantId: 'other' },
    { variantId: [variant.id] },
    { condition: 'new' },
    { condition: ['used', 'used'] },
    { color: ['Rose Gold', 'Rose Gold'] },
    { color: ' ' },
    { offer_id: 'offer' },
    { utm_source: 'feed' },
    { [bucket]: ['streaming', 'metadata-blocking'] },
    { [bucket]: 'other' },
  ])('rejects ambiguous or unsupported inputs %o', (overrides) => {
    expect(
      verifiedFeedVariantId({ ...feed, ...overrides }, variant)
    ).toBeUndefined();
  });
});
