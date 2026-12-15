import { describe, expect, it } from 'vitest';
import { generateOpenAIFeed } from './legacy-feed-generator';
import { createLegacyFeedTestFixtures } from './legacy-feed-generator.test-fixtures';

const { merchant, parseLine, product } = createLegacyFeedTestFixtures();

describe('generateOpenAIFeed policy-aware availability', () => {
  it('uses available_units for serialized_strict variants hydrated with stock_quantity 0', () => {
    const lines = generateOpenAIFeed(
      [
        product({
          manage_stock: true,
          stock: 5,
          inventory_tracking_policy: 'serialized_strict',
          variants: [
            {
              id: 'variant-strict-in-stock',
              sku: 'SKU-STRICT-5',
              attributes: { storage: '256GB' },
              stock_quantity: 0,
              effective_policy: 'serialized_strict',
              available_units: 5,
            },
          ],
        }),
      ],
      merchant,
      'https://ogabassey.com'
    );

    expect(lines).toHaveLength(1);
    expect(parseLine(lines[0])).toMatchObject({
      id: 'SKU-STRICT-5',
      availability: 'in_stock',
      quantity: 5,
    });
  });

  it('enforces serialized_strict zero units even when parent manage_stock is false', () => {
    const lines = generateOpenAIFeed(
      [
        product({
          manage_stock: false,
          stock: 0,
          variants: [
            {
              id: 'variant-strict-zero',
              sku: 'SKU-STRICT-0',
              attributes: { storage: '512GB' },
              stock_quantity: 0,
              inventory_tracking_policy: 'serialized_strict',
              effective_policy: 'serialized_strict',
              available_units: 0,
            },
          ],
        }),
      ],
      merchant,
      'https://ogabassey.com'
    );

    expect(lines).toHaveLength(1);
    expect(parseLine(lines[0])).toMatchObject({
      id: 'SKU-STRICT-0',
      availability: 'out_of_stock',
      quantity: 0,
    });
  });

  it('keeps serialized_then_unlimited simple and variant items in_stock with unbounded quantity when on-hand is 0', () => {
    const lines = generateOpenAIFeed(
      [
        product({
          id: 'product-simple-unlimited',
          sku: 'SIMPLE-UNLIMITED',
          manage_stock: true,
          stock: 0,
          stock_quantity: 0,
          inventory_tracking_policy: 'serialized_then_unlimited',
          effective_policy: 'serialized_then_unlimited',
          available_units: 0,
        }),
        product({
          id: 'product-variant-unlimited',
          manage_stock: true,
          stock: 0,
          variants: [
            {
              id: 'variant-unlimited',
              sku: 'VARIANT-UNLIMITED',
              attributes: { color: 'Black' },
              stock_quantity: 0,
              effective_policy: 'serialized_then_unlimited',
              available_units: 0,
            },
          ],
        }),
      ],
      merchant,
      'https://ogabassey.com'
    );

    expect(lines).toHaveLength(2);
    expect(parseLine(lines[0])).toMatchObject({
      id: 'SIMPLE-UNLIMITED',
      availability: 'in_stock',
      quantity: 9999,
    });
    expect(parseLine(lines[1])).toMatchObject({
      id: 'VARIANT-UNLIMITED',
      availability: 'in_stock',
      quantity: 9999,
    });
  });
});
