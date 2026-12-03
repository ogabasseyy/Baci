import { describe, expect, it } from 'vitest';
import type { ChatwootProductCard } from '@/lib/chatwoot/product-card-projection';
import {
  buildComparisonCard,
  enrichChatAutoReplyCard,
  formatCardVariantHighlight,
} from './chat-auto-reply-rich-cards';

const inspectedIphone: ChatwootProductCard = {
  slug: 'iphone-13',
  name: 'iPhone 13',
  price: 385000,
  currency: 'NGN',
  availability: 'in_stock',
  image: 'https://cdn.example.test/iphone-13.avif',
  variants: [
    {
      id: '33333333-3333-4333-8333-333333333333',
      attributes: { storage: '128GB', color: 'Blue' },
      price: 385000,
      availability: 'in_stock',
      condition: 'used',
    },
    {
      id: '44444444-4444-4444-8444-444444444444',
      attributes: { storage: '256GB', color: 'Midnight' },
      price: 495000,
      availability: 'in_stock',
      condition: 'new',
    },
  ],
};

describe('chat-auto-reply-rich-cards', () => {
  it('formats concise condition and storage highlights from inspected variants', () => {
    expect(formatCardVariantHighlight(inspectedIphone)).toBe(
      'Used/New · 128GB, 256GB'
    );
  });

  it('enriches a card with preloaded initialProduct and highlight', () => {
    const enriched = enrichChatAutoReplyCard(
      {
        name: 'iPhone 13',
        slug: 'iphone-13',
        brand: 'Apple',
        priceLabel: 'From ₦385,000',
        currency: 'NGN',
      },
      inspectedIphone
    );

    expect(enriched).toMatchObject({
      slug: 'iphone-13',
      imageUrl: 'https://cdn.example.test/iphone-13.avif',
      highlight: 'Used/New · 128GB, 256GB',
      initialProduct: inspectedIphone,
    });
  });

  it('builds a comparison card when comparing 2–3 products with specs and variant summaries', () => {
    const card = buildComparisonCard({
      cards: [
        {
          name: 'iPhone 13',
          slug: 'iphone-13',
          brand: 'Apple',
          priceLabel: 'From ₦385,000',
          highlight: 'Used/New · 128GB, 256GB',
        },
        {
          name: 'Samsung Galaxy S24',
          slug: 'samsung-galaxy-s24',
          brand: 'Samsung',
          priceLabel: '₦690,000',
        },
      ],
      inspectedProducts: new Map([['iphone-13', inspectedIphone]]),
      specHighlights: [
        {
          productName: 'iPhone 13',
          productSlug: 'iphone-13',
          topic: 'camera specifications',
          summary: 'Dual 12MP camera system.',
          source: 'https://support.apple.com/en-us/111872',
        },
      ],
    });

    expect(card).toEqual({
      title: 'Compare options',
      items: [
        {
          slug: 'iphone-13',
          name: 'iPhone 13',
          brand: 'Apple',
          priceLabel: 'From ₦385,000',
          availability: 'in_stock',
          variantSummary: 'Used/New · 128GB, 256GB',
          specSummary: 'Dual 12MP camera system.',
        },
        {
          slug: 'samsung-galaxy-s24',
          name: 'Samsung Galaxy S24',
          brand: 'Samsung',
          priceLabel: '₦690,000',
          availability: 'in_stock',
        },
      ],
    });
  });

  it('returns undefined when fewer than 2 products are present', () => {
    expect(
      buildComparisonCard({
        cards: [{ name: 'iPhone 13', slug: 'iphone-13' }],
      })
    ).toBeUndefined();
  });
});
