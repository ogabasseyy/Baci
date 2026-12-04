import { describe, expect, it } from 'vitest';
import type { RepairFeedItem } from '@/lib/storefront-repairs/repairs-feed-data';
import { generateRepairsFacebookFeed } from './feed-builder';

const merchant = {
  business_name: 'Ogabassey',
  payout_currency: 'NGN',
  logo_url: 'https://cdn.example.com/logo.png',
};

const baseItem: RepairFeedItem = {
  quoteId: 'quote-1',
  price: 25000,
  isFromPrice: true,
  partQuality: null,
  description: null,
  serviceTypeName: 'Screen Replacement',
  deviceId: 'device-1',
  deviceSlug: 'apple-iphone-13',
  deviceBrand: 'Apple',
  deviceModel: 'iPhone 13',
  deviceImageUrl: 'https://cdn.example.com/iphone-13.jpg',
  productId: 'product-1',
  productImageUrl: 'https://cdn.example.com/product-1.jpg',
};

describe('generateRepairsFacebookFeed', () => {
  it('emits a valid empty catalog when there are no items', () => {
    const xml = generateRepairsFacebookFeed(
      [],
      merchant,
      'https://ogabassey.com'
    );

    expect(xml).toContain('<?xml version="1.0" encoding="UTF-8"?>');
    expect(xml).toContain('<rss version="2.0"');
    expect(xml).not.toContain('<item>');
  });

  it('emits one item per quote using the linked product image first', () => {
    const xml = generateRepairsFacebookFeed(
      [baseItem],
      merchant,
      'https://ogabassey.com'
    );

    expect(xml).toContain('<g:id>quote-1</g:id>');
    expect(xml).toContain(
      '<g:title>Apple iPhone 13 Screen Replacement</g:title>'
    );
    expect(xml).toContain('<g:availability>in stock</g:availability>');
    expect(xml).toContain('<g:price>25000.00 NGN</g:price>');
    expect(xml).toContain(
      '<g:image_link>https://cdn.example.com/product-1.jpg</g:image_link>'
    );
    expect(xml).toContain(
      '<g:link>https://ogabassey.com/repairs/apple-iphone-13?utm_source=facebook&amp;utm_medium=feed&amp;utm_campaign=repairs_catalog&amp;quote=quote-1#repair-quote-1</g:link>'
    );
    expect(xml).toContain('<g:brand>Ogabassey</g:brand>');
    expect(xml).toContain(
      '<g:google_product_category>Service &gt; Repair &amp; Installation Service</g:google_product_category>'
    );
    expect(xml).toContain('<g:product_type>Repair Services</g:product_type>');
    expect(xml).toContain('<g:custom_label_0>Apple</g:custom_label_0>');
    expect(xml).toContain(
      '<g:custom_label_1>Screen Replacement</g:custom_label_1>'
    );
  });

  it('identifies screen grades and explains that the listed price is a starting price', () => {
    const aftermarket = {
      ...baseItem,
      partQuality: 'Aftermarket OLED (Grade B)',
    };
    const premium = {
      ...baseItem,
      quoteId: 'quote-2',
      partQuality: 'Premium screen (Grade A)',
    };
    const xml = generateRepairsFacebookFeed(
      [aftermarket, premium],
      merchant,
      'https://ogabassey.com'
    );

    expect(xml).toContain('<g:id>quote-1</g:id>');
    expect(xml).toContain('<g:id>quote-2</g:id>');
    expect(xml).toContain(
      'repairs_catalog&amp;quote=quote-1#repair-quote-1</g:link>'
    );
    expect(xml).toContain(
      'repairs_catalog&amp;quote=quote-2#repair-quote-2</g:link>'
    );
    expect(xml).toContain(
      '<g:title>Apple iPhone 13 Screen Replacement – Aftermarket OLED (Grade B)</g:title>'
    );
    expect(xml).toContain(
      '<g:title>Apple iPhone 13 Screen Replacement – Premium screen (Grade A)</g:title>'
    );
    expect(xml).toContain('<g:description>Starting price.');
  });

  it('keeps the model, service and grade identifiable in long titles', () => {
    const quality = `Original display ${'q'.repeat(90)} (Grade A)`;
    const xml = generateRepairsFacebookFeed(
      [
        {
          ...baseItem,
          deviceModel: `iPhone 13 ${'📱'.repeat(138)} Pro Max`,
          partQuality: quality,
          description: 'd'.repeat(5000),
        },
      ],
      merchant,
      'https://ogabassey.com'
    );

    const title = /<g:title>([^<]+)<\/g:title>/.exec(xml)?.[1] ?? '';
    const description =
      /<g:description>([^<]+)<\/g:description>/.exec(xml)?.[1] ?? '';
    expect([...title]).toHaveLength(150);
    expect(title).toContain('iPhone 13');
    expect(title).toContain('Pro Max Screen Replacement');
    expect(title).toContain('Screen Replacement');
    expect(title.endsWith(' (Grade A)')).toBe(true);
    expect(description).toHaveLength(5000);
    expect(description.startsWith('Starting price.')).toBe(true);
  });

  it('renders a grade without a separator when all service fields are blank', () => {
    const xml = generateRepairsFacebookFeed(
      [
        {
          ...baseItem,
          deviceBrand: ' ',
          deviceModel: ' ',
          serviceTypeName: ' ',
          partQuality: 'Grade A',
        },
      ],
      merchant,
      'https://ogabassey.com'
    );

    expect(xml).toContain('<g:title>Grade A</g:title>');
  });

  it('omits blank labels and limits populated ones', () => {
    const xml = generateRepairsFacebookFeed(
      [{ ...baseItem, deviceBrand: '   ', serviceTypeName: 's'.repeat(120) }],
      merchant,
      'https://ogabassey.com'
    );

    expect(xml).not.toContain('<g:custom_label_0>');
    expect(xml).toContain(
      `<g:custom_label_1>${'s'.repeat(100)}</g:custom_label_1>`
    );
  });

  it('falls back to the device image when no product is linked', () => {
    const item: RepairFeedItem = {
      ...baseItem,
      productId: null,
      productImageUrl: null,
    };

    const xml = generateRepairsFacebookFeed(
      [item],
      merchant,
      'https://ogabassey.com'
    );

    expect(xml).toContain(
      '<g:image_link>https://cdn.example.com/iphone-13.jpg</g:image_link>'
    );
  });

  it('falls back to the merchant logo when neither product nor device image exist', () => {
    const item: RepairFeedItem = {
      ...baseItem,
      productId: null,
      productImageUrl: null,
      deviceImageUrl: null,
    };

    const xml = generateRepairsFacebookFeed(
      [item],
      merchant,
      'https://ogabassey.com'
    );

    expect(xml).toContain(
      '<g:image_link>https://cdn.example.com/logo.png</g:image_link>'
    );
  });

  it('skips an item entirely when no image can be resolved', () => {
    const item: RepairFeedItem = {
      ...baseItem,
      productId: null,
      productImageUrl: null,
      deviceImageUrl: null,
    };

    const xml = generateRepairsFacebookFeed(
      [item],
      { ...merchant, logo_url: null },
      'https://ogabassey.com'
    );

    expect(xml).not.toContain('<item>');
    expect(xml).not.toContain('<g:id>quote-1</g:id>');
  });

  it('uses the quote description when provided instead of the generated fallback', () => {
    const item: RepairFeedItem = {
      ...baseItem,
      description: 'Genuine OEM screen with 90-day warranty.',
    };

    const xml = generateRepairsFacebookFeed(
      [item],
      merchant,
      'https://ogabassey.com'
    );

    expect(xml).toContain(
      '<g:description>Starting price. Final quote is confirmed after inspection. Genuine OEM screen with 90-day warranty.</g:description>'
    );
  });
});
