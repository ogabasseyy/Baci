import { describe, expect, it } from 'vitest';
import {
  chatComparisonCardSchema,
  chatComparisonItemSchema,
  chatDeliveryQuoteOptionSchema,
  chatDeliveryQuoteSchema,
  chatSpecHighlightSchema,
  chatSpecHighlightsListSchema,
} from './chat-auto-reply';

const validSpec = {
  productName: ' iPhone 15 Pro ',
  productSlug: ' iphone-15-pro ',
  topic: 'MagSafe support' as const,
  summary: ' Supports MagSafe up to 15W. ',
  source: ' https://support.apple.com/iphone-15-pro ',
};

const validItem = {
  slug: ' iphone-15-pro ',
  name: ' iPhone 15 Pro ',
  brand: ' Apple ',
  priceLabel: ' From ₦1,450,000 ',
  availability: 'in_stock' as const,
  variantSummary: ' 256GB · New ',
  specSummary: ' Titanium frame ',
};

const validDeliveryOption = {
  displayName: ' Lagos Standard ',
  price: 0,
  currency: 'NGN',
  deliveryRange: ' 1-2 business days ',
  isPickup: false,
};

describe('chatSpecHighlightSchema & chatSpecHighlightsListSchema', () => {
  it('trims valid spec highlights at max string boundaries', () => {
    const parsed = chatSpecHighlightSchema.parse({
      productName: ` ${'p'.repeat(120)} `,
      productSlug: ` ${'s'.repeat(160)} `,
      topic: 'camera specifications',
      summary: ` ${'d'.repeat(700)} `,
      source: ` ${'u'.repeat(240)} `,
    });
    expect(parsed.productName).toBe('p'.repeat(120));
    expect(parsed.productSlug).toBe('s'.repeat(160));
    expect(parsed.summary).toBe('d'.repeat(700));
    expect(parsed.source).toBe('u'.repeat(240));
  });

  it.each([
    ['blank productName', { ...validSpec, productName: '   ' }],
    ['productName > 120', { ...validSpec, productName: 'p'.repeat(121) }],
    ['productSlug > 160', { ...validSpec, productSlug: 's'.repeat(161) }],
    ['unknown topic', { ...validSpec, topic: 'warranty' }],
    ['summary > 700', { ...validSpec, summary: 'd'.repeat(701) }],
    ['source > 240', { ...validSpec, source: 'u'.repeat(241) }],
  ])('rejects spec highlight with %s', (_label, value) => {
    expect(chatSpecHighlightSchema.safeParse(value).success).toBe(false);
  });

  it('enforces list bounds (min 1, max 3)', () => {
    expect(chatSpecHighlightsListSchema.safeParse([]).success).toBe(false);
    expect(
      chatSpecHighlightsListSchema.safeParse([validSpec, validSpec, validSpec])
        .success
    ).toBe(true);
    expect(
      chatSpecHighlightsListSchema.safeParse([
        validSpec,
        validSpec,
        validSpec,
        validSpec,
      ]).success
    ).toBe(false);
  });
});

describe('chatComparisonItemSchema & chatComparisonCardSchema', () => {
  it('accepts valid comparison cards with 2–3 items', () => {
    const parsed = chatComparisonCardSchema.parse({
      title: ' Compare options ',
      items: [validItem, { ...validItem, slug: 'galaxy-s24' }],
    });
    expect(parsed.title).toBe('Compare options');
    expect(parsed.items[0]?.slug).toBe('iphone-15-pro');
  });

  it.each([
    ['slug > 160', { ...validItem, slug: 's'.repeat(161) }],
    ['name > 120', { ...validItem, name: 'n'.repeat(121) }],
    ['brand > 80', { ...validItem, brand: 'b'.repeat(81) }],
    ['priceLabel > 80', { ...validItem, priceLabel: 'p'.repeat(81) }],
    ['unknown availability', { ...validItem, availability: 'preorder' }],
    ['variantSummary > 180', { ...validItem, variantSummary: 'v'.repeat(181) }],
    ['specSummary > 280', { ...validItem, specSummary: 'x'.repeat(281) }],
  ])('rejects comparison item with %s', (_label, value) => {
    expect(chatComparisonItemSchema.safeParse(value).success).toBe(false);
  });

  it('enforces card item bounds (min 2, max 3) and title length', () => {
    expect(
      chatComparisonCardSchema.safeParse({
        title: 'Compare',
        items: [validItem],
      }).success
    ).toBe(false);
    expect(
      chatComparisonCardSchema.safeParse({
        title: 'Compare',
        items: [validItem, validItem, validItem, validItem],
      }).success
    ).toBe(false);
    expect(
      chatComparisonCardSchema.safeParse({
        title: 't'.repeat(121),
        items: [validItem, validItem],
      }).success
    ).toBe(false);
  });
});

describe('chatDeliveryQuoteOptionSchema & chatDeliveryQuoteSchema', () => {
  it('accepts zero and positive finite prices and valid ISO-3 currencies', () => {
    const parsed = chatDeliveryQuoteSchema.parse({
      state: ' Lagos ',
      currency: 'NGN',
      options: [validDeliveryOption, { ...validDeliveryOption, price: 4500.5 }],
      timelineNote: ' Estimated delivery: 1-2 days. ',
    });
    expect(parsed.state).toBe('Lagos');
    expect(parsed.options[0]?.price).toBe(0);
    expect(parsed.options[1]?.price).toBe(4500.5);
  });

  it.each([
    ['blank displayName', { ...validDeliveryOption, displayName: '  ' }],
    [
      'displayName > 120',
      { ...validDeliveryOption, displayName: 'd'.repeat(121) },
    ],
    ['negative price', { ...validDeliveryOption, price: -1 }],
    [
      'non-finite price',
      { ...validDeliveryOption, price: Number.POSITIVE_INFINITY },
    ],
    ['lowercase currency', { ...validDeliveryOption, currency: 'ngn' }],
    ['4-char currency', { ...validDeliveryOption, currency: 'NGNN' }],
    [
      'deliveryRange > 80',
      { ...validDeliveryOption, deliveryRange: 'r'.repeat(81) },
    ],
  ])('rejects delivery option with %s', (_label, value) => {
    expect(chatDeliveryQuoteOptionSchema.safeParse(value).success).toBe(false);
  });

  it('enforces state length (2..100), options max 6, and timelineNote max 240', () => {
    expect(
      chatDeliveryQuoteSchema.safeParse({
        state: 'L',
        currency: 'NGN',
        options: [],
        timelineNote: 'Confirmed at checkout.',
      }).success
    ).toBe(false);
    expect(
      chatDeliveryQuoteSchema.safeParse({
        state: 'Lagos',
        currency: 'NGN',
        options: Array.from({ length: 7 }, () => validDeliveryOption),
        timelineNote: 'Confirmed at checkout.',
      }).success
    ).toBe(false);
    expect(
      chatDeliveryQuoteSchema.safeParse({
        state: 'Lagos',
        currency: 'NGN',
        options: [],
        timelineNote: 'n'.repeat(241),
      }).success
    ).toBe(false);
  });
});
