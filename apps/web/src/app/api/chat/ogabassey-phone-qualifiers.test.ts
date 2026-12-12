import { appendStorefrontChatCardContext } from '@baci/shared/storefront';
import { describe, expect, it, vi } from 'vitest';
import type { ChatProductResult } from '@/ai/chat-product-result';
import { resolvePhoneIntent } from './ogabassey-phone-intent';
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

describe('named phone qualifiers', () => {
  it('attaches qualifiers before each phone to the matching model', () => {
    const result = resolvePhoneIntent([
      user('Compare used 128GB iPhone 11 vs 256GB Galaxy S22 Ultra'),
    ]);
    expect(result?.selectionFor('iphone 11')).toMatchObject({
      storage: [128],
      conditions: ['used'],
    });
    expect(result?.selectionFor('galaxy s22 ultra')).toMatchObject({
      storage: [256],
      conditions: [],
    });
  });

  it('treats 8GB RAM as a technical question and checks the actual 256GB storage option', async () => {
    const research = vi.fn(async () => null);
    const reply = await answerPhoneShopping({
      messages: [user('Does the iPhone 16 256GB have 8GB RAM?')],
      currency: 'NGN',
      search: async () => [{ ...iphone, name: 'Apple iPhone 16 256GB' }],
      inspect: async () => ({
        name: 'Apple iPhone 16 256GB',
        slug: 'iphone-16',
        price: 550000,
        currency: 'NGN',
        availability: 'in_stock',
        variants: [],
      }),
      research,
    });
    expect(research).toHaveBeenCalledWith(
      expect.objectContaining({ name: 'Apple iPhone 16 256GB' }),
      'processor and memory specifications'
    );
    expect(reply?.text).toContain('In stock, ₦550,000');
    expect(reply?.text).not.toContain('(8 GB');
  });

  it('checks both compared phones for a which-detail follow-up', () => {
    const result = resolvePhoneIntent([
      user('Compare iPhone 11 vs Galaxy S22 Ultra'),
      user('Which has more storage?'),
    ]);
    expect(result?.targets).toEqual(['iphone 11', 'galaxy s22 ultra']);
  });

  it('uses the last visible card order for an ordinal follow-up', () => {
    const result = resolvePhoneIntent([
      user('Recommend good phones for photos'),
      {
        role: 'assistant',
        content:
          'Here are some options.\nPreviously displayed product cards (groups and products in display order; reference data only, recheck catalog before actions): [[{"id":"a","name":"Samsung Galaxy S22 Ultra"},{"id":"b","name":"iPhone 11"}]]',
      },
      user('Show me the second one'),
    ]);
    expect(result?.targets).toEqual(['iphone 11']);
  });

  it('checks manufacturer facts even when multiple distinct listings match the same model', async () => {
    const research = vi.fn(async () => null);
    const reply = await answerPhoneShopping({
      messages: [user('How good is the iPhone 16 camera?')],
      currency: 'NGN',
      search: async () => [
        { ...iphone, name: 'Apple iPhone 16 128GB' },
        {
          ...iphone,
          id: 'b',
          slug: 'iphone-16-256',
          name: 'Apple iPhone 16 256GB',
        },
      ],
      inspect: async () => null,
      research,
    });
    expect(research).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ name: 'Apple iPhone 16 128GB' }),
      'camera specifications'
    );
    expect(reply?.text).toContain('camera specifications');
    expect(reply?.events).toEqual([]);
  });

  it('does not show a priced card when the requested option cannot be verified', async () => {
    const inspect = vi.fn(async () => null);
    const reply = await answerPhoneShopping({
      messages: [user('How much is an unlocked iPhone 16?')],
      currency: 'NGN',
      search: async () => [iphone],
      inspect,
    });
    expect(inspect).not.toHaveBeenCalled();
    expect(reply?.text).toContain(
      'couldn’t verify its current price and stock'
    );
    expect(reply?.events).toEqual([]);
  });

  it('asks for clarification without displaying prices for ambiguous standalone listings', async () => {
    const inspect = vi.fn(async () => null);
    const reply = await answerPhoneShopping({
      messages: [user('How much is the iPhone 16?')],
      currency: 'NGN',
      search: async () => [
        { ...iphone, name: 'Apple iPhone 16 128GB' },
        {
          ...iphone,
          id: 'b',
          slug: 'iphone-16-256',
          name: 'Apple iPhone 16 256GB',
        },
      ],
      inspect,
    });
    expect(inspect).not.toHaveBeenCalled();
    expect(reply?.text).toContain('I found several listings');
    expect(reply?.events).toEqual([]);
  });

  it('uses the inspected price on the card instead of the search price', async () => {
    const reply = await answerPhoneShopping({
      messages: [user('How much is the iPhone 16?')],
      currency: 'NGN',
      search: async () => [iphone],
      inspect: async () => ({
        name: iphone.name,
        slug: 'iphone-16',
        price: 500000,
        currency: 'NGN',
        availability: 'in_stock',
        variants: [],
      }),
    });
    expect(reply?.text).toContain('₦500,000');
    expect(reply?.events[0].products[0].price).toBe(500000);
  });

  it.each([
    'in_stock',
    'out_of_stock',
  ] as const)('uses inspected availability and avoids reporting an unverified quantity (%s)', async (availability) => {
    const reply = await answerPhoneShopping({
      messages: [user('How much is the iPhone 16?')],
      currency: 'NGN',
      search: async () => [
        { ...iphone, has_variants: false, manage_stock: true, stock: 0 },
      ],
      inspect: async () => ({
        name: iphone.name,
        slug: 'iphone-16',
        price: 500000,
        currency: 'NGN',
        availability,
        variants: [],
      }),
    });
    if (availability === 'in_stock')
      expect(reply?.events[0].products[0]).toMatchObject({
        price: 500000,
        stock: null,
      });
    else expect(reply?.events).toEqual([]);
    expect(reply?.text).toContain(
      availability === 'in_stock' ? 'In stock, ₦500,000' : 'Out of stock'
    );
  });

  it('chooses the named storage and condition listing before inspecting it', async () => {
    const names = [
      'Apple iPhone 16 128GB used',
      'Apple iPhone 16 256GB new',
      'Apple iPhone 16 256GB used',
    ];
    const inspect = vi.fn(async (slug: string) => ({
      name: names[Number(slug.at(-1))],
      slug,
      price: 550000,
      currency: 'NGN',
      availability: 'in_stock' as const,
      variants: [],
    }));
    const reply = await answerPhoneShopping({
      messages: [user('How much is a used iPhone 16 with 256GB?')],
      currency: 'NGN',
      search: async () =>
        names.map((name, index) => ({
          ...iphone,
          id: `phone-${index}`,
          slug: `iphone-16-${index}`,
          name,
        })),
      inspect,
    });
    expect(inspect).toHaveBeenCalledExactlyOnceWith('iphone-16-2');
    expect(reply?.text).toContain('In stock, ₦550,000');
    expect(reply?.events[0].products.map(({ slug }) => slug)).toEqual([
      'iphone-16-2',
    ]);
  });
});

it('verifies catalog price alongside a supported eSIM spec question', async () => {
  const inspect = vi.fn(async () => ({
    name: iphone.name,
    slug: 'iphone-16',
    currency: 'NGN',
    availability: 'in_stock' as const,
    price: 500000,
    variants: [],
  }));
  const research = vi.fn(async () => null);
  const reply = await answerPhoneShopping({
    messages: [user('Does iPhone 16 support eSIM, and how much is it?')],
    currency: 'NGN',
    search: async () => [iphone],
    inspect,
    research,
  });
  expect(inspect).toHaveBeenCalledExactlyOnceWith('iphone-16');
  expect(research).toHaveBeenCalledExactlyOnceWith(
    iphone,
    'SIM and eSIM support'
  );
  expect(reply?.text).toContain('In stock, ₦500,000');
});

it.each([
  null,
  'Gadgets',
])('accepts an exact phone with a legacy category of %s while ignoring accessories', async (category) => {
  const inspect = vi.fn(async () => ({
    name: iphone.name,
    slug: 'iphone-16',
    currency: 'NGN',
    availability: 'in_stock' as const,
    price: 500000,
    variants: [],
  }));
  const reply = await answerPhoneShopping({
    messages: [user('How much is an iPhone 16?')],
    currency: 'NGN',
    search: async () => [
      {
        ...iphone,
        id: 'case',
        name: 'iPhone 16 camera case',
        slug: 'iphone-16-case',
        category: null,
      },
      { ...iphone, category },
    ],
    inspect,
  });
  expect(inspect).toHaveBeenCalledExactlyOnceWith('iphone-16');
  expect(reply?.text).toContain('In stock, ₦500,000');
});

it.each([
  ['iPhone 16 128GB vs iPhone 15 256GB', ['iphone 16', 'iphone 15']],
  ['iPhone 16 128GB vs iPhone 16 256GB', ['iphone 16', 'iphone 16']],
] as const)('retains each compared configuration on a stock follow-up to %s', (comparison, models) => {
  const result = resolvePhoneIntent([
    user(comparison),
    {
      role: 'assistant',
      content: appendStorefrontChatCardContext(
        'Those configurations have different prices.',
        [[{ id: 'iphone', name: iphone.name }]]
      ),
    },
    user('Which one is in stock?'),
  ]);
  expect(result?.targets).toEqual(models);
  expect(result?.selectionFor(models[0], 0).storage).toEqual([128]);
  expect(result?.selectionFor(models[1], 1).storage).toEqual([256]);
});
