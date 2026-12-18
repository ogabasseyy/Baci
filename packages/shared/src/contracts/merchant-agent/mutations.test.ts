import { describe, expect, it } from 'vitest';
import {
  adjustProductStockOrPriceInputSchema,
  createAgentProductRequestSchema,
} from './mutations';

const VALID_UUID = '11111111-1111-4111-8111-111111111111';

describe('merchant-agent mutation contracts', () => {
  it('accepts newStock or stockDelta independently and rejects both or neither', () => {
    expect(
      adjustProductStockOrPriceInputSchema.safeParse({
        productId: VALID_UUID,
        stockDelta: 5,
      }).success
    ).toBe(true);

    expect(
      adjustProductStockOrPriceInputSchema.safeParse({
        productId: VALID_UUID,
        newStock: 10,
        stockDelta: 5,
      }).success
    ).toBe(false);

    expect(
      adjustProductStockOrPriceInputSchema.safeParse({
        productId: VALID_UUID,
      }).success
    ).toBe(false);
  });

  it('permits only supported parent product conditions (new, used, open_box)', () => {
    const base = {
      idempotencyKey: VALID_UUID,
      name: 'Fast Charger',
      description: '20W USB-C charger',
      price: 15000,
      stockQuantity: 10,
      manageStock: true,
      lowStockThreshold: 2,
      status: 'draft' as const,
      imageUrls: [],
    };

    expect(
      createAgentProductRequestSchema.safeParse({
        ...base,
        condition: 'open_box',
      }).success
    ).toBe(true);
    expect(
      createAgentProductRequestSchema.safeParse({
        ...base,
        condition: 'refurbished',
      }).success
    ).toBe(false);
  });
});
