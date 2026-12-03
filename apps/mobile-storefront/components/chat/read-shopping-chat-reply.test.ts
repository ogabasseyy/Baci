import { readShoppingChatReply } from './read-shopping-chat-reply';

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

describe('iOS shopping chat transport', () => {
  it('reads products from the versioned response', async () => {
    const events = [
      {
        type: 'present_products',
        title: 'Comparison',
        intent: 'details',
        products: [product],
      },
    ];
    await expect(
      readShoppingChatReply(
        response(
          JSON.stringify({
            version: 1,
            text: 'In stock',
            events,
          })
        )
      )
    ).resolves.toEqual({ text: 'In stock', events });
  });

  it('works against legacy or degraded plain-text servers', async () => {
    await expect(
      readShoppingChatReply(response('  Please try again.  ', 'text/plain'))
    ).resolves.toEqual({
      text: 'Please try again.',
      events: [],
    });
  });

  it('rejects unknown formats and never renders an arbitrary image scheme', async () => {
    const events = [
      {
        type: 'present_products',
        title: 'Products',
        intent: 'details',
        products: [{ ...product, imageUrl: 'file:///etc/passwd' }],
      },
    ];
    await expect(
      readShoppingChatReply(
        response(
          JSON.stringify({ version: 1, text: 'Here is a phone', events })
        )
      )
    ).rejects.toThrow();
    await expect(
      readShoppingChatReply(
        response(
          JSON.stringify({ version: 2, text: 'New protocol', events: [] })
        )
      )
    ).rejects.toThrow();
  });
});
