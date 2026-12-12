import { readShoppingChatReply } from './read-shopping-chat-reply';

const mockWarn = jest.fn();
jest.mock('@/lib/logger', () => ({
  createLogger: () => ({ warn: (...args: unknown[]) => mockWarn(...args) }),
}));

const mediaType = 'application/vnd.baci.storefront-agent-ui+json';
const product = {
  id: 'phone',
  name: 'iPhone 11',
  slug: 'iphone-11',
  imageUrl: null,
  category: 'Phones',
  brand: 'Apple',
  description: null,
  hasVariants: true,
  manageStock: true,
  price: 250000,
  stock: 0,
};
const response = (text: string, type = mediaType) => ({
  headers: new Headers({ 'Content-Type': `${type}; charset=utf-8` }),
  text: async () => text,
});

it('keeps valid cards after unusable events and products', async () => {
  const event = {
    type: 'present_products',
    title: 'Options',
    intent: 'details',
    products: [product],
  };
  const invalidProduct = { ...product, imageUrl: 'file:///invalid' };
  const body = JSON.stringify({
    version: 1,
    text: 'Here is one phone',
    events: [
      null,
      {},
      { products: [] },
      { ...event, products: [...Array(7).fill(invalidProduct), product] },
    ],
  });
  await expect(readShoppingChatReply(response(body))).resolves.toEqual({
    text: 'Here is one phone',
    events: [event],
  });
});

it('rejects oversized text or envelopes before decoding events', async () => {
  await expect(
    readShoppingChatReply(response('x'.repeat(256_001)))
  ).resolves.toEqual({
    text: 'I received an incomplete reply. Please try again.',
    events: [],
  });
});

it('logs entries dropped due to event and product caps', async () => {
  mockWarn.mockClear();
  const event = {
    type: 'present_products',
    intent: 'details',
    title: 'Options',
    products: Array.from({ length: 7 }, (_, index) => ({
      ...product,
      id: `phone-${index}`,
    })),
  };
  const reply = await readShoppingChatReply(
    response(
      JSON.stringify({
        version: 1,
        text: 'Available phones',
        events: Array.from({ length: 4 }, () => event),
      })
    )
  );
  expect(reply.events).toHaveLength(3);
  expect(reply.events.every(({ products }) => products.length === 6)).toBe(
    true
  );
  expect(mockWarn).toHaveBeenCalledWith(
    'Shopping reply contained unusable card data',
    { events: 1, products: 3 }
  );
});
