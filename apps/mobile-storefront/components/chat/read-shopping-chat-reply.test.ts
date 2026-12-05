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

  it('works against legacy or degraded plain-text servers', async () => {
    await expect(
      readShoppingChatReply(response('  Please try again.  ', 'text/plain'))
    ).resolves.toEqual({
      text: 'Please try again.',
      events: [],
    });
  });

  it('applies the message character limit to a legacy plain-text reply', async () => {
    await expect(
      readShoppingChatReply(response('x'.repeat(100_001), 'text/plain'))
    ).resolves.toEqual({
      text: 'I received an incomplete reply. Please try again.',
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

  it.each([
    '[In stock] The iPhone is available.',
    '[2026 iPhone lineup](https://ogabassey.com/phones)',
    '{Stock} options are available.',
  ])('preserves bracket-prefixed legacy text: %s', async (text) => {
    await expect(
      readShoppingChatReply(response(text, 'text/plain'))
    ).resolves.toEqual({ text, events: [] });
  });

  it('keeps malformed envelope JSON out of a plain-text response', async () => {
    await expect(
      readShoppingChatReply(response('{"version":1,"text":"', 'text/plain'))
    ).resolves.toEqual({
      text: 'I received an incomplete reply. Please try again.',
      events: [],
    });
  });

  it('preserves plain text sent with the versioned content type', async () => {
    await expect(
      readShoppingChatReply(response('The catalog is temporarily unavailable.'))
    ).resolves.toEqual({
      text: 'The catalog is temporarily unavailable.',
      events: [],
    });
  });

  it('keeps readable text mislabeled as ordinary JSON', async () => {
    await expect(
      readShoppingChatReply(
        response('The catalog is temporarily unavailable.', 'application/json')
      )
    ).resolves.toEqual({
      text: 'The catalog is temporarily unavailable.',
      events: [],
    });
  });

  it.each([
    '<iPhone 11> is listed in 128 GB.',
    '<Stock> 2 phones are available.',
  ])('keeps an angle-bracket label in a legacy plain-text reply: %s', async (text) => {
    await expect(
      readShoppingChatReply(response(text, 'text/plain'))
    ).resolves.toEqual({ text, events: [] });
  });

  it.each([
    ['temporarily unavailable', 'text/html'],
    ['<div>Temporarily unavailable</div>', 'text/plain'],
    ['<hr>Temporarily unavailable', 'text/plain'],
    ['<section aria-label="error">Temporarily unavailable', 'text/plain'],
    ['<failure-code/>Temporarily unavailable', 'text/plain'],
    ['<service-error>Temporarily unavailable</service-error>', 'text/plain'],
  ])('rejects an HTML error response: %s', async (text, contentType) => {
    await expect(
      readShoppingChatReply(response(text, contentType))
    ).resolves.toEqual({
      text: 'I received an incomplete reply. Please try again.',
      events: [],
    });
  });

  it('keeps a leading less-than symbol while blocking HTML error pages', async () => {
    await expect(
      readShoppingChatReply(response('< ₦200,000', 'text/plain'))
    ).resolves.toEqual({ text: '< ₦200,000', events: [] });
    await expect(
      readShoppingChatReply(
        response('<html><body>Unavailable</body></html>', 'text/plain')
      )
    ).resolves.toEqual({
      text: 'I received an incomplete reply. Please try again.',
      events: [],
    });
  });

  it('keeps truncated JSON out of the conversation', async () => {
    await expect(
      readShoppingChatReply(response('{"version":1,"text":"'))
    ).resolves.toEqual({
      text: 'I received an incomplete reply. Please try again.',
      events: [],
    });
  });

  it('shows retry guidance for a malformed text field', async () => {
    await expect(
      readShoppingChatReply(
        response(
          JSON.stringify({
            version: 1,
            text: [],
            events: [],
          })
        )
      )
    ).resolves.toEqual({
      text: 'I received an incomplete reply. Please try again.',
      events: [],
    });
  });
});
