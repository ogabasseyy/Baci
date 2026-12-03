import { requestChatReply } from './request-chat-reply';
import type { ChatMessage } from './types';

jest.mock('@/lib/config', () => ({ CONFIG: { MERCHANT_SLUG: 'ogabassey' } }));

const originalFetch = global.fetch;
afterEach(() => {
  global.fetch = originalFetch;
});

async function request(tenant?: string, rich = false) {
  const body = jest.fn(async () =>
    rich
      ? JSON.stringify({
          version: 1,
          text: 'Here is an iPhone.',
          events: [
            {
              type: 'present_products',
              intent: 'details',
              title: 'Phone',
              products: [
                {
                  id: 'iphone',
                  name: 'iPhone 11',
                  slug: 'iphone-11',
                  imageUrl: null,
                  category: 'Phones',
                  brand: 'Apple',
                  description: null,
                  hasVariants: true,
                  manageStock: true,
                  price: 250000,
                  stock: 3,
                },
              ],
            },
          ],
        })
      : 'Here is your price.'
  );
  global.fetch = jest.fn().mockResolvedValue({
    ok: true,
    status: 200,
    text: body,
    headers: new Headers({
      ...(tenant ? { 'x-baci-santa-merchant-slug': tenant } : {}),
      ...(rich
        ? { 'Content-Type': 'application/vnd.baci.storefront-agent-ui+json' }
        : {}),
    }),
  });
  let messages: ChatMessage[] = [];
  await requestChatReply({
    createMessageId: (prefix) => prefix,
    history: [],
    messageText: 'How much is iPhone 11?',
    onReply: jest.fn(),
    santaMode: false,
    scrollToBottom: jest.fn(),
    setIsLoading: jest.fn(),
    setMessages: (update) => {
      messages = typeof update === 'function' ? update(messages) : update;
    },
  });
  return { body, messages };
}

it('rejects a foreign storefront response before reading its text', async () => {
  const { body, messages } = await request('another-store');
  expect(body).not.toHaveBeenCalled();
  expect(messages[0]).toMatchObject({ id: 'error' });
});

it('keeps support for a legacy text response without a tenant header', async () => {
  const { messages } = await request();
  expect(messages[0]).toMatchObject({
    id: 'ai',
    text: 'Here is your price.',
  });
});

it('shows rich reply text without enabling cards when the storefront header is missing', async () => {
  const { messages } = await request(undefined, true);
  expect(messages[0]).toMatchObject({
    id: 'ai',
    text: 'Here is an iPhone.',
  });
  expect(messages[0].events).toBeUndefined();
  expect((await request('ogabassey', true)).messages[0].events).toHaveLength(1);
});

it('keeps displayed card references in the next request without retaining price claims in the references', async () => {
  const { messages } = await request('ogabassey', true);
  const fetchReply = jest.fn().mockResolvedValue({
    ok: true,
    status: 200,
    headers: new Headers(),
    text: async () => 'The iPhone.',
  });
  global.fetch = fetchReply;
  await requestChatReply({
    createMessageId: (prefix) => prefix,
    history: messages,
    messageText: 'Which one is in stock?',
    onReply: jest.fn(),
    santaMode: false,
    scrollToBottom: jest.fn(),
    setIsLoading: jest.fn(),
    setMessages: jest.fn(),
  });
  const body = JSON.parse(fetchReply.mock.calls[0][1].body);
  expect(body.messages[0].content).toContain(
    'Previously displayed product cards'
  );
  expect(body.messages[0].content).toContain(
    '{"id":"iphone","name":"iPhone 11"}'
  );
  expect(body.messages[0].content).not.toContain('250000');
});
