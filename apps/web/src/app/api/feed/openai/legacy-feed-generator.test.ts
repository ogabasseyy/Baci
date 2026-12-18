import { describe, expect, it } from 'vitest';
import type { Merchant } from './feed-types';
import { generateOpenAIFeed } from './legacy-feed-generator';
import { createLegacyFeedTestFixtures } from './legacy-feed-generator.test-fixtures';

const { merchant, parseLine, product } = createLegacyFeedTestFixtures();

describe('generateOpenAIFeed', () => {
  it('builds canonical policy URLs and normalizes trailing base URL slashes', () => {
    const [line] = generateOpenAIFeed(
      [product({ manage_stock: false, stock: 0 })],
      merchant,
      'https://ogabassey.com/'
    );
    const parsed = parseLine(line);

    expect(parsed).toMatchObject({
      title: 'Test Phone',
      description: 'A strong phone',
      link: 'https://ogabassey.com/products/test-phone',
      merchant_url: 'https://ogabassey.com',
      return_policy_url: 'https://ogabassey.com/returns',
      shipping_policy_url: 'https://ogabassey.com/shipping',
      terms_of_service_url: 'https://ogabassey.com/terms',
      availability: 'in_stock',
      quantity: 9999,
    });
  });

  it('uses unmanaged product stock as authoritative for variants', () => {
    const lines = generateOpenAIFeed(
      [
        product({
          manage_stock: false,
          variants: [
            {
              id: 'variant-1',
              sku: 'SKU-RED',
              attributes: { color: 'Red' },
              stock_quantity: 0,
            },
          ],
        }),
      ],
      merchant,
      'https://ogabassey.com'
    );
    const parsed = parseLine(lines[0]);

    expect(parsed).toMatchObject({
      id: 'SKU-RED',
      title: 'Test Phone - Red',
      availability: 'in_stock',
      quantity: 9999,
    });
  });

  it('reflects managed variant stock quantities', () => {
    const [line] = generateOpenAIFeed(
      [
        product({
          manage_stock: true,
          variants: [
            {
              id: 'variant-1',
              sku: 'SKU-RED',
              attributes: { color: 'Red' },
              stock_quantity: 2,
            },
          ],
        }),
      ],
      merchant,
      'https://ogabassey.com'
    );
    const parsed = parseLine(line);

    expect(parsed).toMatchObject({
      id: 'SKU-RED',
      availability: 'in_stock',
      quantity: 2,
    });
  });

  it('excludes zero-priced variants and includes storage in title', () => {
    const lines = generateOpenAIFeed(
      [
        product({
          manage_stock: true,
          variants: [
            {
              id: 'variant-free',
              sku: 'SKU-FREE',
              attributes: { Color: 'Red', Storage: '128GB' },
              price_override: 0,
              stock_quantity: 2,
            },
            {
              id: 'variant-paid',
              sku: 'SKU-PAID',
              attributes: { Color: 'Blue', Storage: '256GB' },
              price_override: 40_000,
              stock_quantity: 3,
            },
          ],
        }),
      ],
      merchant,
      'https://ogabassey.com'
    );
    const parsed = parseLine(lines[0]);

    expect(lines).toHaveLength(1);
    expect(parsed).toMatchObject({
      id: 'SKU-PAID',
      title: 'Test Phone - Blue - 256GB',
      price: '40000.00 NGN',
    });
  });

  it('filters invalid prices and missing item identifiers', () => {
    const lines = generateOpenAIFeed(
      [
        product({ id: '', price: Number.NaN }),
        product({ id: '', sku: '', price: 50_000 }),
        product({
          id: 'product-with-variants',
          manage_stock: true,
          variants: [
            {
              id: '',
              sku: '',
              attributes: { color: 'Red' },
              price_override: 40_000,
              stock_quantity: 2,
            },
            {
              id: 'variant-valid',
              sku: 'SKU-VALID',
              attributes: { color: 'Blue', size: 'XL' },
              price_override: Number.POSITIVE_INFINITY,
              stock_quantity: 2,
            },
          ],
        }),
      ],
      merchant,
      'https://ogabassey.com'
    );

    expect(lines).toEqual([]);
  });

  it('returns one JSONL line per valid product in input order', () => {
    const lines = generateOpenAIFeed(
      [
        product({ id: 'product-1' }),
        product({ id: 'product-2', name: 'Case' }),
      ],
      merchant,
      'https://ogabassey.com'
    );

    expect(lines).toHaveLength(2);
    expect(parseLine(lines[0])).toMatchObject({ id: 'product-1' });
    expect(parseLine(lines[1])).toMatchObject({ id: 'product-2' });
  });

  it('returns no lines for empty products or blank product names', () => {
    expect(generateOpenAIFeed([], merchant, 'https://ogabassey.com')).toEqual(
      []
    );
    expect(
      generateOpenAIFeed(
        [product({ name: '   ' })],
        merchant,
        'https://ogabassey.com'
      )
    ).toEqual([]);
  });

  it('emits the merchant payout currency for non-NGN merchants', () => {
    const ghMerchant: Merchant = {
      id: 'merchant-2',
      business_name: 'Accra Store',
      country: 'GH',
      payout_currency: 'GHS',
      slug: 'accra-store',
    };
    const [line] = generateOpenAIFeed(
      [product()],
      ghMerchant,
      'https://accra-store.com'
    );
    const parsed = parseLine(line);

    expect(parsed).toMatchObject({ price: '50000.00 GHS' });
  });

  it('falls back to the platform default (NGN) when payout currency is missing', () => {
    const merchantWithoutCurrency: Merchant = {
      id: 'merchant-1',
      business_name: 'Ogabassey',
      slug: 'ogabassey',
    };
    const [line] = generateOpenAIFeed(
      [product()],
      merchantWithoutCurrency,
      'https://ogabassey.com'
    );
    const parsed = parseLine(line);

    expect(parsed).toMatchObject({ price: '50000.00 NGN' });
  });

  it('preserves valid fractional NGN and USD prices while rounding zero-decimal currencies', () => {
    const [ngnLine] = generateOpenAIFeed(
      [product({ price: 123_456.89 })],
      merchant,
      'https://ogabassey.com'
    );
    expect(parseLine(ngnLine)).toMatchObject({ price: '123456.89 NGN' });

    const jpyMerchant: Merchant = {
      id: 'merchant-jpy',
      business_name: 'Tokyo Store',
      country: 'JP',
      payout_currency: 'JPY',
      slug: 'tokyo-store',
    };
    const [jpyLine] = generateOpenAIFeed(
      [product({ price: 1999.6 })],
      jpyMerchant,
      'https://tokyo-store.example'
    );
    expect(parseLine(jpyLine)).toMatchObject({ price: '2000.00 JPY' });

    const usdMerchant: Merchant = {
      id: 'merchant-usd',
      business_name: 'US Store',
      country: 'US',
      payout_currency: 'USD',
      slug: 'us-store',
    };
    const [usdLine] = generateOpenAIFeed(
      [product({ price: 99.89 })],
      usdMerchant,
      'https://us-store.example'
    );
    expect(parseLine(usdLine)).toMatchObject({ price: '99.89 USD' });
  });

  it('prioritizes in-stock rows ahead of out-of-stock rows in stable order', () => {
    const lines = generateOpenAIFeed(
      [
        product({
          id: 'oos-1',
          name: 'Sold Out One',
          manage_stock: true,
          stock: 0,
        }),
        product({
          id: 'in-1',
          name: 'In Stock One',
          manage_stock: true,
          stock: 4,
        }),
        product({
          id: 'oos-2',
          name: 'Sold Out Two',
          manage_stock: true,
          stock: 0,
        }),
        product({
          id: 'in-2',
          name: 'In Stock Two',
          manage_stock: false,
          stock: 0,
        }),
      ],
      merchant,
      'https://ogabassey.com'
    );

    expect(lines.map((line) => parseLine(line).id)).toEqual([
      'in-1',
      'in-2',
      'oos-1',
      'oos-2',
    ]);
  });

  it('emits per-variant normalized conditions and falls back to the product condition when omitted', () => {
    const lines = generateOpenAIFeed(
      [
        product({
          condition: 'new',
          manage_stock: true,
          variants: [
            {
              id: 'var-used',
              sku: 'SKU-USED',
              attributes: { color: 'Blue' },
              condition: 'used',
              price_override: 45_000,
              stock_quantity: 2,
            },
            {
              id: 'var-open-box',
              sku: 'SKU-OB',
              attributes: { color: 'Silver' },
              condition: 'open_box',
              price_override: 48_000,
              stock_quantity: 2,
            },
            {
              id: 'var-fallback',
              sku: 'SKU-FALLBACK',
              attributes: { color: 'Black' },
              condition: null,
              price_override: 50_000,
              stock_quantity: 2,
            },
          ],
        }),
      ],
      merchant,
      'https://ogabassey.com'
    );

    expect(
      lines.map((line) => {
        const parsed = parseLine(line);
        return { id: parsed.id, condition: parsed.condition };
      })
    ).toEqual([
      { id: 'SKU-USED', condition: 'used' },
      { id: 'SKU-OB', condition: 'refurbished' },
      { id: 'SKU-FALLBACK', condition: 'new' },
    ]);
  });
});
