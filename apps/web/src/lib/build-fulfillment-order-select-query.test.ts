import { describe, expect, it } from 'vitest';
import { buildFulfillmentOrderSelectQuery } from './build-fulfillment-order-select-query';

describe('buildFulfillmentOrderSelectQuery', () => {
  it('embeds products:product_id inside order_items only for order_delivered', () => {
    const base = 'id, order_number, order_items(id, product_id, name)';
    const delivered = buildFulfillmentOrderSelectQuery(base, 'order_delivered');
    expect(delivered).toContain('order_items(products:product_id(');
    expect(delivered).toContain('id, product_id, name)');

    expect(buildFulfillmentOrderSelectQuery(base, 'order_shipped')).toBe(base);
  });

  it('passes through mocked query strings unchanged', () => {
    expect(
      buildFulfillmentOrderSelectQuery(
        'mock-order-with-items-query',
        'order_delivered'
      )
    ).toBe('mock-order-with-items-query');
  });
});
