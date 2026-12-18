import { getChatDisplayProducts } from './get-chat-display-products';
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

  it.each([
    [1, mediaType, true],
    [2, mediaType, false],
    [1, 'text/plain', false],
  ])('reads verified sources only from a supported reply (%s, %s)', async (version, type, verified) => {
    const source = 'https://support.apple.com/111831';
    const text = `Source: ${source}`;
    const reply = response(JSON.stringify({ text, events: [], version }), type);
    reply.headers.set('x-baci-chat-verified-sources', JSON.stringify([source]));
    await expect(readShoppingChatReply(reply)).resolves.toEqual({
      text,
      events: [],
      ...(verified ? { verifiedSources: [source] } : {}),
    });
    reply.headers.set('x-baci-chat-verified-sources', 'malformed');
    await expect(readShoppingChatReply(reply)).resolves.toEqual({
      text,
      events: [],
    });
  });

  it('drops one malformed image card while retaining valid text and cards', async () => {
    const event = {
      type: 'present_products',
      title: 'Options',
      intent: 'details',
      products: [product],
    };
    await expect(
      readShoppingChatReply(
        response(
          JSON.stringify({
            version: 1,
            text: 'Readable reply',
            events: [
              {
                ...event,
                products: [
                  { ...product, id: 'bad', imageUrl: 'not a URL' },
                  product,
                ],
              },
            ],
          })
        )
      )
    ).resolves.toEqual({ text: 'Readable reply', events: [event] });
  });

  it.each([
    'text/plain',
    'application/json',
  ])('recovers text without cards from a mislabeled envelope (%s)', async (type) => {
    const body = JSON.stringify({
      version: 1,
      text: 'Readable reply',
      events: [
        {
          type: 'present_products',
          title: 'Options',
          intent: 'details',
          products: [product],
        },
      ],
    });
    await expect(readShoppingChatReply(response(body, type))).resolves.toEqual({
      text: 'Readable reply',
      events: [],
    });
  });

  it('retains useful text and omits an invalid native route from decoded product cards', async () => {
    const { text, events } = await readShoppingChatReply(
      response(
        JSON.stringify({
          version: 1,
          text: 'The iPhone 11 is available.',
          events: [
            {
              type: 'present_products',
              title: 'Phones',
              intent: 'details',
              products: [
                product,
                { ...product, id: 'invalid-route', slug: '../checkout' },
              ],
            },
          ],
        })
      )
    );

    expect(text).toBe('The iPhone 11 is available.');
    expect(getChatDisplayProducts(events)).toEqual([product]);
  });

  it('keeps a useful reply and valid cards when another card is invalid', async () => {
    const event = {
      type: 'present_products',
      title: 'Products',
      intent: 'details',
    };
    const products = [
      product,
      { ...product, imageUrl: 'file:///private/invalid' },
    ];
    await expect(
      readShoppingChatReply(
        response(
          JSON.stringify({
            version: 1,
            text: 'Here is a phone',
            events: [{ ...event, products }],
          })
        )
      )
    ).resolves.toEqual({
      text: 'Here is a phone',
      events: [{ ...event, products: [product] }],
    });
  });

  it('keeps validated text without interpreting unknown event versions', async () => {
    const warning = jest.spyOn(console, 'warn').mockImplementation(() => {});
    await expect(
      readShoppingChatReply(
        response(
          JSON.stringify({
            version: 2,
            text: 'New protocol',
            events: [{ type: 'open_url' }],
          })
        )
      )
    ).resolves.toEqual({ text: 'New protocol', events: [] });
    expect(warning.mock.calls.flat()).toContain(
      'Shopping reply used an unsupported card version'
    );
    warning.mockRestore();
  });
});
