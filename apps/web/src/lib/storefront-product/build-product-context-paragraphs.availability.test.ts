import { describe, expect, it } from 'vitest';
import { buildProductContextParagraphs } from './build-product-context-paragraphs';

describe('buildProductContextParagraphs availability copy', () => {
  it('keeps unknown stock separate from explicitly unmanaged inventory', () => {
    const nullStockParagraphs = buildProductContextParagraphs({
      merchantBusinessName: 'Ogabassey',
      categorySlug: 'smartphones',
      categoryName: 'Smartphones',
      currentProduct: {
        slug: 'samsung-galaxy-s25',
        name: 'Samsung Galaxy S25',
        price: 950_000,
        stock: null,
      },
    });

    expect(nullStockParagraphs[0]).toContain(
      'Live stock, selected options and delivery timing should still be confirmed at checkout.'
    );
    expect(nullStockParagraphs[0]).not.toContain('out of stock');

    const unmanagedZeroStockParagraphs = buildProductContextParagraphs({
      merchantBusinessName: 'Ogabassey',
      categorySlug: 'smartphones',
      categoryName: 'Smartphones',
      currentProduct: {
        slug: 'iphone-16-pro-max',
        name: 'iPhone 16 Pro Max',
        price: 1_950_000,
        stock: 0,
        manage_stock: false,
        product_key_specs: { ram_gb: 8, storage_gb: 256 },
      },
    });

    expect(unmanagedZeroStockParagraphs[0]).toContain(
      'Review your selected options and delivery timing at checkout.'
    );
    expect(unmanagedZeroStockParagraphs.join(' ')).not.toMatch(
      /stock|availability/i
    );
  });
});
