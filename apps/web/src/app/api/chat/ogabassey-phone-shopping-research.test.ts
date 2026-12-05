import { expect, it, vi } from 'vitest';
import type { ChatProductResult } from '@/ai/chat-product-result';
import type { EkaetteProductSpecResult } from '@/ai/ekaette-product-research';
import { compileShoppingIntent } from '@/lib/ekaette-shopping/compile-shopping-intent';
import { answerPhoneShopping } from './ogabassey-phone-shopping';

const user = (content: string) => ({ role: 'user' as const, content });
const iphone: ChatProductResult = {
  id: 'iphone',
  slug: 'iphone-16',
  name: 'Apple iPhone 16',
  brand: 'Apple',
  category: 'Phones',
  image_url: null,
  description: null,
  has_variants: false,
  manage_stock: true,
  stock: 5,
  price: 550000,
  status: 'active',
};

it.each([
  false,
  true,
])('answers a technical question across tied listings (also asks for price: %s)', async (asksForPrice) => {
  const inspect = vi.fn(async () => null);
  const research = vi.fn(
    async (
      _product: ChatProductResult,
      topic: EkaetteProductSpecResult['topic']
    ) => ({
      productName: 'Apple iPhone 16',
      summary: 'It has a 48MP Fusion camera.',
      source: 'https://support.apple.com/en-us/121029',
      topic,
    })
  );
  const reply = await answerPhoneShopping({
    messages: [
      user(
        asksForPrice
          ? 'What camera does the iPhone 16 have, and how much is it?'
          : 'What camera does the iPhone 16 have?'
      ),
    ],
    currency: 'NGN',
    search: async () => [
      iphone,
      { ...iphone, id: 'other', slug: 'iphone-16-used' },
    ],
    inspect,
    research,
  });
  expect(research).toHaveBeenCalledExactlyOnceWith(
    iphone,
    'camera specifications'
  );
  expect(inspect).not.toHaveBeenCalled();
  expect(reply?.text).toContain('48MP Fusion camera');
  expect(reply?.text?.includes('several listings')).toBe(asksForPrice);
  expect(reply?.events).toEqual([]);
  expect(reply?.verifiedSources).toEqual([
    'https://support.apple.com/en-us/121029',
  ]);
});

it('does not assume which iPhone SE generation a technical question is about', async () => {
  const research = vi.fn(async () => null);
  const reply = await answerPhoneShopping({
    messages: [user('What camera does the iPhone SE have?')],
    currency: 'NGN',
    search: async () => [
      {
        ...iphone,
        id: 'se-2020',
        slug: 'se-2020',
        name: 'Apple iPhone SE 2020',
      },
      {
        ...iphone,
        id: 'se-2022',
        slug: 'se-2022',
        name: 'Apple iPhone SE 2022',
      },
    ],
    inspect: async () => null,
    research,
  });
  expect(research).not.toHaveBeenCalled();
  expect(reply?.text).toContain('several listings');
});

it('distinguishes the better camera from the phone the shopper can afford', async () => {
  const galaxy = {
    ...iphone,
    id: 'galaxy',
    slug: 'galaxy-s22-ultra',
    name: 'Samsung Galaxy S22 Ultra',
    price: 650000,
  };
  const plannedIntent = compileShoppingIntent(
    {
      intent: 'recommend',
      targets: [iphone.name.replace('Apple ', ''), galaxy.name].map(
        (model) => ({
          model,
          storage: [],
          colors: [],
          conditions: [],
        })
      ),
      priority: 'camera',
      budget: { currency: 'NGN', amount: 600000, exclusive: false },
    },
    'NGN'
  );
  expect(plannedIntent).not.toBeNull();
  const reply = await answerPhoneShopping({
    messages: [user('Which camera is better if I can spend up to ₦600,000?')],
    currency: 'NGN',
    plannedIntent: plannedIntent ?? undefined,
    search: async (name) => (name === 'iphone 16' ? [iphone] : [galaxy]),
    inspect: async (slug) => ({
      name: slug === iphone.slug ? iphone.name : galaxy.name,
      slug,
      currency: 'NGN',
      price: slug === iphone.slug ? iphone.price : galaxy.price,
      availability: 'in_stock',
      variants: [],
    }),
    research: async (product, topic) => ({
      productName: product.name,
      summary:
        product.id === galaxy.id ? 'Dedicated telephoto lens' : 'Wide cameras',
      source:
        product.id === galaxy.id
          ? 'https://samsung.com/'
          : 'https://apple.com/',
      topic,
    }),
    recommend: async () => 1,
  });
  expect(reply?.text).toContain(
    'the manufacturer specs favor Samsung Galaxy S22 Ultra'
  );
  expect(reply?.text).toContain('Apple iPhone 16 fits your budget');
  expect(reply?.text).not.toContain('couldn’t verify which phone is better');
  expect(reply?.events[0]?.products.map(({ id }) => id)).toEqual(['iphone']);
  expect(reply?.verifiedSources).toEqual([
    'https://apple.com/',
    'https://samsung.com/',
  ]);
});

it.each([
  false,
  true,
])('keeps available catalog facts when spec research rejects (multiple listings: %s)', async (multiple) => {
  const research = vi.fn().mockRejectedValue(new Error('Research unavailable'));
  const reply = await answerPhoneShopping({
    messages: [user('How much is the iPhone 16 and how good is the camera?')],
    currency: 'NGN',
    search: async () =>
      multiple
        ? [iphone, { ...iphone, id: 'other', slug: 'iphone-16-used' }]
        : [iphone],
    inspect: async () => ({
      name: iphone.name,
      slug: 'iphone-16',
      price: 550000,
      currency: 'NGN',
      availability: 'in_stock',
      variants: [],
    }),
    research,
  });
  expect(reply?.text).toContain(
    multiple ? 'several listings' : 'In stock, ₦550,000'
  );
  if (multiple) {
    expect(research).toHaveBeenCalledOnce();
    expect(reply?.events).toEqual([]);
  } else {
    expect(research).toHaveBeenCalledOnce();
    expect(reply?.text).toContain('couldn’t verify camera specifications');
  }
});

it('retains verified price and the product card if the other phone lookup fails', async () => {
  const reply = await answerPhoneShopping({
    messages: [user('Compare iPhone 16 with Galaxy S22 Ultra')],
    currency: 'NGN',
    search: async (name) => {
      if (name === 'iphone 16') return [iphone];
      throw new Error('Catalog temporarily unavailable');
    },
    inspect: async () => ({
      name: iphone.name,
      slug: 'iphone-16',
      currency: 'NGN',
      price: 550000,
      availability: 'in_stock',
      variants: [],
    }),
  });
  expect(reply?.text).toContain('In stock, ₦550,000');
  expect(reply?.text).toContain(
    'I couldn’t check the catalog for galaxy s22 ultra'
  );
  expect(reply?.events[0].products.map(({ id }) => id)).toEqual(['iphone']);
});

it('defers phones with condition offers to the existing offer-aware catalog path', async () => {
  expect(
    await answerPhoneShopping({
      messages: [user('How much is the iPhone 16?')],
      currency: 'NGN',
      search: async () => [iphone],
      inspect: async () => 'unsupported_condition_offers' as const,
    })
  ).toBeNull();
});

it('keeps the supported comparison operand when the other asks for an unlocked phone', async () => {
  const reply = await answerPhoneShopping({
    messages: [user('Compare an unlocked Galaxy S22 Ultra with iPhone 16')],
    currency: 'NGN',
    search: async (name) =>
      name === 'iphone 16'
        ? [iphone]
        : [
            {
              ...iphone,
              id: 'galaxy',
              name: 'Samsung Galaxy S22 Ultra',
              slug: 'galaxy',
            },
          ],
    inspect: async (slug) => ({
      name: iphone.name,
      slug,
      currency: 'NGN',
      price: 550000,
      availability: 'in_stock',
      variants: [],
    }),
  });
  expect(reply?.events[0].products.map(({ id }) => id)).toEqual(['iphone']);
});

it.each([
  ['Show me an unlocked iPhone 16', 'How much is it?'],
  ['Show me iPhone 16', 'Only unlocked ones', 'How much is it?'],
  ['Show me iPhone 16 with 12GB RAM and 256GB storage'],
  ['Do you have a 5G iPhone 16?'],
  ['Do you have a 4G iPhone 16?', 'How much is it?'],
])('does not confirm stock for an unverified configuration: %s', async (...turns) => {
  const inspect = vi.fn(async () => null);
  const reply = await answerPhoneShopping({
    messages: turns.map(user),
    currency: 'NGN',
    search: async () => [iphone],
    inspect,
  });
  expect(inspect).not.toHaveBeenCalled();
  expect(reply?.text).toContain('couldn’t verify its current price and stock');
  expect(reply?.events).toEqual([]);
});

it.each([
  'What are the iPhone 16 camera and battery specs?',
  'Which has the better camera, iPhone 16 or Galaxy S22 Ultra?',
])('defers a technical question that needs more than one independent summary: %s', async (text) => {
  expect(
    await answerPhoneShopping({
      messages: [user(text)],
      currency: 'NGN',
      search: async () => [iphone],
      inspect: async () => null,
    })
  ).toBeNull();
});

it('retains the verified half of a comparison when the other phone has unsupported condition offers', async () => {
  const galaxy = {
    ...iphone,
    id: 'galaxy',
    name: 'Samsung Galaxy S22 Ultra',
    slug: 'galaxy-s22-ultra',
    has_condition_offers: true,
  };
  const reply = await answerPhoneShopping({
    messages: [user('Compare iPhone 16 with Galaxy S22 Ultra')],
    currency: 'NGN',
    search: async (name) => (name === 'iphone 16' ? [iphone] : [galaxy]),
    inspect: async (slug) =>
      slug === iphone.slug
        ? {
            name: iphone.name,
            slug,
            currency: 'NGN',
            price: 550000,
            availability: 'in_stock',
            variants: [],
          }
        : 'unsupported_condition_offers',
  });
  expect(reply?.text).toContain('In stock, ₦550,000');
  expect(reply?.text).toContain(
    'Samsung Galaxy S22 Ultra is listed. I couldn’t verify its condition-specific prices or stock.'
  );
  expect(reply?.events[0].products.map(({ id }) => id)).toEqual(['iphone']);
});

it('preserves stock and cards when one manufacturer lookup is unavailable', async () => {
  const galaxy: ChatProductResult = {
    ...iphone,
    id: 'galaxy',
    name: 'Samsung Galaxy S22 Ultra',
    slug: 'galaxy-s22-ultra',
  };
  const result = await answerPhoneShopping({
    messages: [
      user('Compare iPhone 16 and Samsung Galaxy S22 Ultra for camera'),
    ],
    currency: 'NGN',
    search: async (name) => (name.startsWith('iphone') ? [iphone] : [galaxy]),
    inspect: async (slug) => ({
      slug,
      name: slug === iphone.slug ? iphone.name : galaxy.name,
      price: 550000,
      currency: 'NGN',
      availability: 'in_stock',
      variants: [],
    }),
    research: async (product, topic) =>
      product === iphone
        ? {
            productName: product.name,
            summary: 'Dual-camera system.',
            source: 'https://support.apple.com/en-us/121029',
            topic,
          }
        : null,
  });
  expect(result?.text).toContain('Dual-camera system.');
  expect(result?.text).toContain('https://support.apple.com/en-us/121029');
  expect(result?.text).toContain(
    'couldn’t verify camera specifications for Samsung'
  );
  expect(result?.events[0].products).toHaveLength(2);
  expect(result?.text).not.toContain('the option I could confirm');
});
