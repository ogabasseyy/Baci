import { describe, expect, it } from 'vitest';
import { resolveQuoteItemProductId } from './resolve-quote-item-product-id';

const VALID_UUID = '550e8400-e29b-41d4-a716-446655440000';
const SECOND_UUID = '660e8400-e29b-41d4-a716-446655440001';

describe('resolveQuoteItemProductId', () => {
  it('prefers valid UUID on product_id and trims whitespace', () => {
    expect(
      resolveQuoteItemProductId({
        product_id: `  ${VALID_UUID}  `,
        id: SECOND_UUID,
      })
    ).toBe(VALID_UUID);
  });

  it('falls back to id when product_id is absent and id is a valid UUID', () => {
    expect(resolveQuoteItemProductId({ id: VALID_UUID })).toBe(VALID_UUID);
  });

  it('returns undefined when product_id or id is synthetic or non-UUID', () => {
    expect(resolveQuoteItemProductId({ product_id: 'prod-1' })).toBeUndefined();
    expect(
      resolveQuoteItemProductId({ id: 'phone-cart-line' })
    ).toBeUndefined();
    expect(resolveQuoteItemProductId({ id: 42 })).toBeUndefined();
    expect(resolveQuoteItemProductId({})).toBeUndefined();
  });

  it('does not fall back to a valid UUID id when product_id is invalid', () => {
    expect(
      resolveQuoteItemProductId({
        product_id: 'legacy-non-uuid',
        id: VALID_UUID,
      })
    ).toBeUndefined();
  });
});
