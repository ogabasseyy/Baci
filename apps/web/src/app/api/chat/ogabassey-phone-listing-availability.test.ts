import { expect, it, vi } from 'vitest';
import type { ChatProductResult } from '@/ai/chat-product-result';
import type { ChatwootProductCard } from '@/lib/chatwoot/product-card-projection';
import { answerPhoneShopping } from './ogabassey-phone-shopping';

it('rechecks an exact configuration when the model search fills its first page', async () => {
  const base: ChatProductResult = {
    id: 'phone',
    slug: 'iphone-16-256',
    name: 'iPhone 16 256GB',
    brand: 'Apple',
    category: 'Phones',
    image_url: null,
    description: null,
    has_variants: false,
    manage_stock: true,
    stock: 1,
    price: 600000,
    status: 'active',
  };
  const reply = await answerPhoneShopping({
    messages: [{ role: 'user', content: 'Is the iPhone 16 256GB in stock?' }],
    currency: 'NGN',
    search: async (query) =>
      query.includes('256GB')
        ? [base]
        : Array.from({ length: 10 }, (_, index) => ({
            ...base,
            id: `other-${index}`,
            slug: `iphone-16-128-${index}`,
            name: 'iPhone 16 128GB',
          })),
    inspect: async (slug) => ({
      slug,
      name: base.name,
      currency: 'NGN',
      price: base.price,
      availability: 'in_stock',
      variants: [],
    }),
  });
  expect(reply?.events).toMatchObject([{ products: [{ id: 'phone' }] }]);
});

it('uses verified PDP stock for a card when search still reports zero', async () => {
  const product: ChatProductResult = {
    id: 'iphone',
    slug: 'iphone-16',
    name: 'iPhone 16',
    brand: 'Apple',
    category: 'Phones',
    image_url: null,
    description: null,
    has_variants: false,
    manage_stock: true,
    stock: 0,
    price: 625000,
    status: 'active',
  };
  const liveCard = {
    name: product.name,
    slug: 'iphone-16',
    currency: 'NGN',
    price: 630000,
    availability: 'in_stock' as const,
    variants: [],
    inventory: { managed: true, quantity: 2 },
  };
  const inputs = {
    messages: [{ role: 'user' as const, content: 'Is iPhone 16 in stock?' }],
    currency: 'NGN',
    search: async () => [product],
  };
  const available = await answerPhoneShopping({
    ...inputs,
    inspect: async () => liveCard,
  });
  expect(available?.events[0]?.products).toMatchObject([
    { price: 630000, stock: 2, manageStock: true },
  ]);
  const soldOut = await answerPhoneShopping({
    ...inputs,
    inspect: async () => ({
      ...liveCard,
      availability: 'out_of_stock',
      inventory: { managed: true, quantity: 0 },
    }),
  });
  expect(soldOut?.text).toContain('Out of stock');
  expect(soldOut?.events).toEqual([]);
});

it('checks a generic listing for the requested live variant when the named listing is sold out', async () => {
  const generic: ChatProductResult = {
    id: 'generic',
    slug: 'iphone-16',
    name: 'Apple iPhone 16',
    brand: 'Apple',
    category: 'Phones',
    image_url: null,
    description: null,
    has_variants: true,
    manage_stock: true,
    stock: 3,
    price: 600000,
    status: 'active',
  };
  const named: ChatProductResult = {
    ...generic,
    id: 'named',
    slug: 'iphone-16-128',
    name: 'Apple iPhone 16 128GB',
    has_variants: false,
    stock: 0,
  };
  const genericCard: ChatwootProductCard = {
    name: generic.name,
    slug: 'iphone-16',
    price: 600000,
    currency: 'NGN',
    availability: 'in_stock',
    variants: [
      {
        id: '128',
        attributes: { storage: '128 GB' },
        price: 625000,
        availability: 'in_stock',
      },
    ],
  };
  const inspect = vi.fn(
    async (slug: string): Promise<ChatwootProductCard> =>
      slug === genericCard.slug
        ? genericCard
        : {
            ...genericCard,
            name: named.name,
            slug,
            availability: 'out_of_stock',
            variants: [],
          }
  );
  const reply = await answerPhoneShopping({
    messages: [{ role: 'user', content: 'Is iPhone 16 128GB in stock?' }],
    currency: 'NGN',
    search: async () => [
      generic,
      named,
      { ...generic, id: 'unused', slug: 'iphone-16-other' },
    ],
    inspect,
  });
  expect(inspect.mock.calls).toEqual([['iphone-16-128'], ['iphone-16']]);
  expect(reply?.text).toContain('iPhone 16 (128 GB) — In stock, ₦625,000');
  expect(reply?.events[0].products).toMatchObject([
    { slug: 'iphone-16', price: 625000 },
  ]);
});

it('uses the catalog UUID for a matching listing without a slug', async () => {
  const id = '1181f79c-262a-4232-af7a-ed48ec2a8460';
  const product: ChatProductResult = {
    id,
    slug: null,
    name: 'Samsung Galaxy A16 5G',
    brand: 'Samsung',
    category: 'Phones',
    image_url: null,
    description: null,
    has_variants: false,
    manage_stock: true,
    stock: 1,
    price: 300000,
    status: 'active',
  };
  const inspect = vi.fn(
    async (slug: string): Promise<ChatwootProductCard> => ({
      slug,
      name: product.name,
      price: product.price,
      currency: 'NGN',
      availability: 'in_stock',
      variants: [],
    })
  );
  const reply = await answerPhoneShopping({
    messages: [{ role: 'user', content: 'How much is the Samsung A16 5G?' }],
    currency: 'NGN',
    search: async () => [
      {
        ...product,
        id: 'lte',
        name: 'Samsung Galaxy A16 LTE',
        slug: 'samsung-a16-lte',
      },
      product,
    ],
    inspect,
  });
  expect(inspect.mock.calls).toEqual([[id]]);
  expect(reply?.events).toMatchObject([
    { products: [{ id, slug: null, price: 300000 }] },
  ]);
});

it('finds a generation-labelled SE without quoting an earlier generation', async () => {
  const search = vi.fn(async (family: string) =>
    family === 'iphone se'
      ? ['iPhone SE 2020', 'iPhone SE (3rd generation)'].map((name, index) => ({
          id: String(index),
          slug: index ? 'iphone-se-2022' : 'iphone-se-2020',
          name,
          brand: 'Apple',
          category: 'Phones',
          image_url: null,
          description: null,
          has_variants: false,
          manage_stock: true,
          stock: 1,
          price: 400000,
          status: 'active',
        }))
      : []
  );
  const inspect = vi.fn(
    async (slug: string): Promise<ChatwootProductCard> => ({
      name: 'iPhone SE (3rd generation)',
      slug,
      price: 400000,
      currency: 'NGN',
      availability: 'in_stock',
      variants: [],
    })
  );
  const reply = await answerPhoneShopping({
    messages: [{ role: 'user', content: 'How much is the iPhone SE 2022?' }],
    currency: 'NGN',
    search,
    inspect,
  });
  expect(inspect).toHaveBeenCalledExactlyOnceWith('iphone-se-2022');
  expect(reply?.events[0].products).toMatchObject([{ slug: 'iphone-se-2022' }]);
});

it('checks live variants on tied generic listings before asking for a finish', async () => {
  const products = ['listing-one', 'listing-two'].map(
    (id): ChatProductResult => ({
      id,
      slug: id,
      name: 'iPhone 16',
      price: 600000,
      brand: 'Apple',
      category: 'Phones',
      stock: 2,
      status: 'active',
      image_url: null,
      description: null,
      has_variants: true,
      manage_stock: true,
    })
  );
  const inspect = vi.fn(
    async (slug: string): Promise<ChatwootProductCard> => ({
      slug,
      name: 'iPhone 16',
      price: 600000,
      currency: 'NGN',
      availability: 'in_stock',
      variants: [
        {
          id: slug,
          price: 600000,
          availability: 'in_stock',
          attributes: { color: slug === 'listing-one' ? 'Blue' : 'Black' },
        },
      ],
    })
  );
  const reply = await answerPhoneShopping({
    messages: [{ role: 'user', content: 'Show me a blue iPhone 16' }],
    currency: 'NGN',
    search: async () => products,
    inspect,
  });
  expect(inspect).toHaveBeenCalledTimes(2);
  expect(reply?.events).toMatchObject([
    { products: [{ slug: 'listing-one' }] },
  ]);
});
