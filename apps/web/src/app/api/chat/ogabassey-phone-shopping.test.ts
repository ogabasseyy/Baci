import { describe, expect, it, vi } from 'vitest';
import type { ChatProductResult } from '@/ai/chat-product-result';
import type { ChatwootProductCard } from '@/lib/chatwoot/product-card-projection';
import { answerPhoneShopping } from './ogabassey-phone-shopping';

const iphone: ChatProductResult = {
  id: '11',
  slug: 'iphone-11',
  name: 'iPhone 11',
  category: 'Phones',
  brand: 'Apple',
  description: null,
  status: 'active',
  image_url: null,
  price: 200000,
  stock: 0,
  has_variants: true,
  manage_stock: true,
};
const galaxy: ChatProductResult = {
  ...iphone,
  id: '22',
  slug: 'samsung-galaxy-s22-ultra',
  name: 'Samsung Galaxy S22 Ultra',
};
const card: ChatwootProductCard = {
  slug: 'iphone-11',
  name: 'iPhone 11',
  currency: 'NGN',
  price: 250000,
  availability: 'in_stock',
  variants: [
    {
      id: 'a',
      attributes: { storage: '64 GB' },
      condition: 'used',
      price: 250000,
      availability: 'in_stock',
    },
    {
      id: 'b',
      attributes: { storage: '128 GB' },
      condition: 'new',
      price: 350000,
      availability: 'in_stock',
    },
    {
      id: 'c',
      attributes: { storage: '256 GB' },
      price: 300000,
      availability: 'out_of_stock',
    },
  ],
};
const user = (content: string) => ({ role: 'user' as const, content });

function run(...messages: ReturnType<typeof user>[]) {
  const search = vi.fn(async (name: string) =>
    name.startsWith('iphone')
      ? [{ ...iphone, name: 'iPhone 11 Pro' }, iphone]
      : name.includes('s22')
        ? [galaxy]
        : []
  );
  const inspect = vi.fn(async (slug: string) =>
    slug === iphone.slug
      ? card
      : {
          ...card,
          slug,
          name: galaxy.name,
          price: 600000,
          variants: [],
        }
  );
  return {
    reply: answerPhoneShopping({ messages, currency: 'NGN', search, inspect }),
    inspect,
    search,
  };
}

describe('Ekaette named phone shopping', () => {
  it('compares the verified prices of two capacities of the same phone', async () => {
    const { reply } = run(user('Compare iPhone 11 64GB vs iPhone 11 128GB'));
    const result = await reply;
    expect(result?.text).toContain('iPhone 11 (64 GB) — In stock, ₦250,000.');
    expect(result?.text).toContain('iPhone 11 (128 GB) — In stock, ₦350,000.');
    expect(result?.text).toContain(
      'iPhone 11 (64 GB) has the lower starting price'
    );
    expect(result?.events[0].products).toMatchObject([{ id: '11' }]);
  });

  it('answers price and availability for the exact model even in Pidgin', async () => {
    const { reply, inspect } = run(
      user('Abeg how much una dey sell iPhone 11 and e dey stock?')
    );
    const result = await reply;
    expect(result?.text).toContain('₦250,000–₦350,000');
    expect(result?.text).toContain('In stock');
    expect(result?.events[0].products.map((product) => product.id)).toEqual([
      '11',
    ]);
    expect(inspect).toHaveBeenCalledExactlyOnceWith('iphone-11');
  });

  it('resolves a chain of follow-ups and preserves a selected storage', async () => {
    const { reply } = run(
      user('iPhone 11'),
      user('What storage options does that one have?'),
      user('128GB please'),
      user('How much is that one?')
    );
    const result = await reply;
    expect(result?.text).toContain('₦350,000');
    expect(result?.text).not.toContain('₦250,000');
  });

  it('names unavailable configurations without quoting them as purchasable', async () => {
    const { reply } = run(user('Do you have the iPhone 11 in 256GB?'));
    expect((await reply)?.text).toContain('Out of stock');
    expect((await reply)?.text).not.toContain('₦300,000');
  });

  it('compares both phones with grounded buying guidance', async () => {
    const { reply } = run(
      user('Compare iPhone 11 vs S22 Ultra. Which should I buy?')
    );
    const result = await reply;
    expect(result?.text).toContain('iPhone 11 has the lower starting price');
    expect(result?.text).toContain('₦600,000');
    expect(result?.events[0].products.map(({ id }) => id)).toEqual([
      '11',
      '22',
    ]);
  });

  it('asks which phone when a reference follows a comparison', async () => {
    const { reply, search } = run(
      user('Compare iPhone 11 vs Samsung Galaxy S22 Ultra'),
      user('How much is that one?')
    );
    expect((await reply)?.text).toContain('Which phone');
    expect(search).not.toHaveBeenCalled();
  });

  it('recognizes Samsung A-series suffixes as part of the model', async () => {
    const phone = {
      ...galaxy,
      slug: 'samsung-galaxy-a07s',
      name: 'Samsung Galaxy A07s',
    };
    const search = vi.fn(async () => [phone]);
    const result = await answerPhoneShopping({
      messages: [user('Do you have a Samsung Galaxy A07s under ₦300,000?')],
      currency: 'NGN',
      search,
      inspect: async () => ({
        ...card,
        slug: phone.slug,
        name: phone.name,
        price: 180000,
        variants: [],
      }),
    });
    expect(search).toHaveBeenCalledWith('galaxy a07s');
    expect(result?.text).toContain('In stock, ₦180,000.');
  });

  it.each([
    ['Tecno Camon 40 Pro 5G', 'tecno camon 40 pro 5g'],
    ['Infinix Note 40 Pro', 'infinix note 40 pro', 'Infinix Note 40 Pro 5G'],
    ['Infinix Note 50 Pro', 'infinix note 50 pro'],
    ['Xiaomi Redmi Note 14 Pro+', 'redmi note 14 pro plus'],
    ['Realme C75', 'realme c75'],
    ['itel A80', 'itel a80'],
  ])('answers stock questions for %s', async (name, model, listed = name) => {
    const phone = { ...galaxy, slug: 'local-phone', name: listed };
    const search = vi.fn(async () => [phone]);
    const reply = await answerPhoneShopping({
      messages: [
        user(`How much is the ${name}?`),
        user('Is that one available?'),
      ],
      currency: 'NGN',
      search,
      inspect: async () => ({
        ...card,
        slug: phone.slug,
        name: listed,
        price: 180000,
        variants: [],
      }),
    });
    expect(search).toHaveBeenCalledWith(model);
    expect(reply?.text).toContain('In stock, ₦180,000.');
  });

  it('chooses the cheaper phone on a comparison follow-up', async () => {
    const { reply } = run(
      user('Compare iPhone 11 vs Samsung Galaxy S22 Ultra'),
      user('Which is cheaper?')
    );
    expect((await reply)?.text).toContain('lower starting price');
  });

  it('filters compared phones using a budget supplied on the next turn', async () => {
    const { reply } = run(
      user('Compare iPhone 11 vs Samsung Galaxy S22 Ultra'),
      user('Which one can I get under ₦300,000?')
    );
    const result = await reply;
    expect(result?.text).toContain('iPhone 11 — In stock, ₦250,000.');
    expect(result?.text).toContain(
      'no matching option meets your ₦300,000 budget'
    );
    expect(result?.text).toContain('iPhone 11 is the option I could confirm');
  });

  it('retains an ordinal choice when the shopper asks again', async () => {
    const { reply } = run(
      user('Compare iPhone 11 vs Samsung Galaxy S22 Ultra'),
      user('Show me the second one'),
      user('How much is it?')
    );
    expect((await reply)?.events[0].products.map(({ id }) => id)).toEqual([
      '22',
    ]);
  });

  it('keeps variant requirements attached to their own phone', async () => {
    const { reply } = run(
      user('Compare iPhone 11 128GB and Samsung Galaxy S22 Ultra')
    );
    const result = await reply;
    expect(result?.text).toContain('iPhone 11 (128 GB) — In stock, ₦350,000');
    expect(result?.text).toContain(
      'Samsung Galaxy S22 Ultra — In stock, ₦600,000'
    );
  });

  it('preserves stock and cards when one manufacturer lookup is unavailable', async () => {
    const result = await answerPhoneShopping({
      messages: [
        user('Compare iPhone 11 and Samsung Galaxy S22 Ultra for camera'),
      ],
      currency: 'NGN',
      search: async (name) => (name.startsWith('iphone') ? [iphone] : [galaxy]),
      inspect: async (slug) =>
        slug === iphone.slug ? card : { ...card, slug, name: galaxy.name },
      research: async (product, topic) =>
        product === iphone
          ? {
              productName: product.name,
              summary: 'Dual-camera system.',
              source: 'https://support.apple.com/en-us/111865',
              topic,
            }
          : null,
    });
    expect(result?.text).toContain('Dual-camera system.');
    expect(result?.text).toContain('https://support.apple.com/en-us/111865');
    expect(result?.text).toContain(
      'couldn’t verify camera specifications for Samsung'
    );
    expect(result?.events[0].products).toHaveLength(2);
    expect(result?.text).not.toContain('the option I could confirm');
  });

  it('does not carry phone context into a new device category', async () => {
    expect(
      await run(user('iPhone 11'), user('Recommend a laptop')).reply
    ).toBeNull();
    expect(
      await run(
        user('iPhone 11'),
        user('Price of a MacBook Air'),
        user('How much is that one?')
      ).reply
    ).toBeNull();
  });

  it('drops old context after a new topic and defers ordinary discovery', async () => {
    expect(
      await run(
        user('iPhone 11'),
        user('Tell me a joke'),
        user('How much is that one?')
      ).reply
    ).toMatchObject({
      text: expect.stringContaining('Which phone'),
    });
    expect(
      await run(user('Recommend gaming phones under ₦500,000')).reply
    ).toBeNull();
    expect(
      await run(user('Do you sell cases for iPhone 11?')).reply
    ).toBeNull();
  });
});
