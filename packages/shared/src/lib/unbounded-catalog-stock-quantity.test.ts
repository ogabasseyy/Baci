import { describe, expect, it } from 'vitest';
import { UNBOUNDED_CATALOG_STOCK_QUANTITY } from './unbounded-catalog-stock-quantity';

describe('UNBOUNDED_CATALOG_STOCK_QUANTITY', () => {
  it('is a positive finite safe integer that survives JSON serialization unchanged', () => {
    expect(Number.isSafeInteger(UNBOUNDED_CATALOG_STOCK_QUANTITY)).toBe(true);
    expect(UNBOUNDED_CATALOG_STOCK_QUANTITY).toBeGreaterThan(0);
    expect(
      JSON.parse(
        JSON.stringify({ stockQuantity: UNBOUNDED_CATALOG_STOCK_QUANTITY })
      )
    ).toEqual({
      stockQuantity: UNBOUNDED_CATALOG_STOCK_QUANTITY,
    });
  });
});
