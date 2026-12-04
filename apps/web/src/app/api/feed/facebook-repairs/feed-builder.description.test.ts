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

describe('repair feed descriptions', () => {
  it('keeps fixed-price descriptions free of a starting-price notice', () => {
    const xml = generateRepairsFacebookFeed(
      [{ ...baseItem, isFromPrice: false, description: 'Includes fitting.' }],
      merchant,
      'https://ogabassey.com'
    );

    expect(xml).toContain(
      '<g:description>Includes fitting. View repair details and book online.</g:description>'
    );
    expect(xml).not.toContain('Starting price.');
  });

  it('keeps generated fixed-price descriptions long enough for Meta', () => {
    const xml = generateRepairsFacebookFeed(
      [
        {
          ...baseItem,
          isFromPrice: false,
          deviceBrand: 'LG',
          deviceModel: 'TV',
          serviceTypeName: 'Repair',
        },
      ],
      { ...merchant, business_name: 'X' },
      'https://ogabassey.com'
    );

    expect(xml).toContain(
      '<g:description>LG TV Repair from X. View repair details and book online.</g:description>'
    );
  });

  it('does not repeat an existing starting-price notice', () => {
    const xml = generateRepairsFacebookFeed(
      [
        { ...baseItem, description: 'Starting price – includes fitting.' },
        {
          ...baseItem,
          quoteId: 'quote-2',
          description:
            'Starting price. Final quote is confirmed after inspection. Includes fitting.',
        },
        {
          ...baseItem,
          quoteId: 'quote-3',
          description: 'Starting prices depend on the part selected.',
        },
        {
          ...baseItem,
          quoteId: 'quote-4',
          description: 'Starting from ₦25,000.',
        },
        {
          ...baseItem,
          quoteId: 'quote-5',
          description: 'Includes fitting. Starting at ₦25,000.',
        },
        {
          ...baseItem,
          quoteId: 'quote-6',
          description: 'From ₦25,000 including fitting.',
        },
        {
          ...baseItem,
          quoteId: 'quote-7',
          description: 'Starting at 25,000 including fitting.',
        },
      ],
      merchant,
      'https://ogabassey.com'
    );

    expect(xml).toContain('<g:description>Starting price – includes fitting.');
    expect(xml).toContain('<g:description>Starting prices depend on the part');
    expect(xml).toContain('<g:description>Includes fitting. Starting at');
    expect(xml).toContain('<g:description>From ₦25,000 including fitting.');
    expect(xml).toContain(
      '<g:description>Starting at 25,000 including fitting.'
    );
    expect(xml).toContain(
      '<g:description>Starting from ₦25,000. View repair details and book online.</g:description>'
    );
    expect(xml.match(/Starting price/gi)).toHaveLength(3);
  });

  it.each([
    'From £25,000 including fitting.',
    'From ₦99 including fitting.',
    'From 25,000 gbp including fitting.',
  ])('discloses the feed price when description copy differs (%s)', (description) => {
    const xml = generateRepairsFacebookFeed(
      [{ ...baseItem, description }],
      merchant,
      'https://ogabassey.com'
    );
    expect(xml).toContain('<g:description>Starting price.');
  });

  it('accepts a matching foreign-currency amount written with a decimal comma', () => {
    const description = 'Starting at £25.000,50 including fitting.';
    const xml = generateRepairsFacebookFeed(
      [{ ...baseItem, price: 25000.5, description }],
      { ...merchant, payout_currency: 'GBP' },
      'https://ogabassey.com'
    );
    expect(xml).toContain(`<g:description>${description}</g:description>`);
  });

  it('still discloses a starting price when the description mentions booking times', () => {
    const xml = generateRepairsFacebookFeed(
      [{ ...baseItem, description: 'Appointments starting at 9am.' }],
      merchant,
      'https://ogabassey.com'
    );

    expect(xml).toContain(
      '<g:description>Starting price. Final quote is confirmed after inspection. Appointments starting at 9am.'
    );
  });
});
