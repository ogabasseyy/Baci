import { describe, expect, it } from 'vitest';
import {
  buildVariantFeedItems,
  type VariantFeedInput,
} from './build-variant-feed-items';

function title(
  name: string,
  attributes: Record<string, string>,
  condition: 'new' | 'used' | 'open_box' = 'used'
) {
  const variant = { id: 'item', condition, attributes, price_override: 100 };
  const input: VariantFeedInput = {
    product: {
      id: 'family',
      name,
      price: 100,
      description: 'Item',
      stock: 1,
      manage_stock: false,
      variants: [variant],
    },
    variants: [variant],
    productUrl: 'https://example.com/product',
    currency: 'NGN',
    brand: 'Brand',
    platform: 'google',
    manifest: [
      {
        variant_id: 'item',
        verified_url: 'https://example.com/product.jpg',
        verified_format: 'jpeg',
        status: 'verified',
        is_primary: true,
        position: 0,
      },
    ],
  };
  let collected = '';
  const xml = buildVariantFeedItems({
    ...input,
    collectListing: (row) => {
      collected = row.title;
    },
  });
  expect(collected).toBeTruthy();
  expect(xml).toContain(`<g:title>${collected}</g:title>`);
  return collected;
}
describe('merchant variant titles', () => {
  it('keeps the condition and hardware ahead of seller notes and repeated graphics', () => {
    expect(
      title('Zephyrus G14', {
        ram: '32GB RAM',
        gpu: 'RTX 4070',
        graphics: 'RTX 4070',
        processor: 'Ryzen 9 8945HS{14th Gen}',
        source_note: 'Boxed,',
        availabilityNote: 'Confirm live price',
        availability_note: 'Confirm live price',
        warranty: 'One year and price',
        pn: 'hidden',
        manufacturerPartNumber: 'hidden',
      })
    ).toBe('Zephyrus G14 - 32GB RAM - Ryzen 9 8945HS - RTX 4070 - Used');
  });
  it('does not repeat embedded specs but keeps distinct values and custom choices', () => {
    expect(
      title(
        'Phone 5G (8GB/256GB)',
        { ram: '8GB', storage: '256GB', connectivity: '5G', finish: 'Matte' },
        'new'
      )
    ).toBe('Phone 5G (8GB/256GB) - Matte - New');
    expect(
      title(
        'Phone 128GB',
        { ram: '8GB', storage: '128GB', color: 'Blue' },
        'open_box'
      )
    ).toBe('Phone 128GB - Blue - 8GB - Open Box');
  });
  it('retains condition and short options when a long value does not fit', () => {
    const value = title('HP OMEN 16', {
      storage: '1TB',
      processor: 'Processor '.repeat(20),
      gpu: 'RTX 5070',
    });
    expect(value).toBe('HP OMEN 16 - 1TB - RTX 5070 - Used');
    const long = title(`Laptop ${'X'.repeat(160)}`, {});
    expect(long.length).toBeLessThanOrEqual(150);
    expect(long.endsWith('... - Used')).toBe(true);
  });
  it('keeps a size that overlaps the model and distinct custom codes', () => {
    expect(title('Model S', { size: 'S', style: 'A-B', pattern: 'A B' })).toBe(
      'Model S - S - A B - A-B - Used'
    );
  });
  it('avoids a doubled Used suffix and a bare display number from laptop imports', () => {
    expect(
      title('Latitude', {
        condition_detail: 'UK Used',
        screen_size: '14',
        display: '14-inch FHD',
      })
    ).toBe('Latitude - 14-inch FHD - UK Used');
  });
  it('keeps the CPU from an imported specification prefixed by the model', () => {
    expect(
      title(
        'HP OMEN 16',
        {
          processor:
            'HP OMEN 16 (Gaming) – Intel Core Ultra 9 285H (Series 2), base 2.90GHz',
          gpu: 'RTX 5070',
          deviceType: 'Laptop',
        },
        'new'
      )
    ).toBe('HP OMEN 16 - Intel Core Ultra 9 285H (Series 2) - RTX 5070 - New');
  });
});
