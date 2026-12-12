import { readShoppingChatReply } from './read-shopping-chat-reply';

const mediaType = 'application/vnd.baci.storefront-agent-ui+json';
const response = (text: string, type = mediaType) => ({
  headers: new Headers({ 'Content-Type': `${type}; charset=utf-8` }),
  text: async () => text,
});

describe('legacy shopping chat replies', () => {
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
