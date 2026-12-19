import { storefrontChatCardContext } from '@baci/shared/storefront';
import { chatRequestHistory, supportHistory } from './chat-request-history';
import { requestChatReply } from './request-chat-reply';
import { request } from './request-chat-reply.fixture';
import type { ChatMessage } from './types';

jest.mock('@/lib/config', () => ({ CONFIG: { MERCHANT_SLUG: 'ogabassey' } }));
jest.mock('expo/fetch', () => ({
  fetch: (...args: Parameters<typeof fetch>) => global.fetch(...args),
}));
jest.mock('./santa-cart', () => ({ fulfilSantaCartActions: jest.fn() }));

const originalFetch = global.fetch;
afterEach(() => {
  global.fetch = originalFetch;
});

it('shows a long cardless reply and caps it in the next request', async () => {
  const { maxMessageLength } = storefrontChatCardContext;
  const text = 'x'.repeat(maxMessageLength + 1);
  const headers = new Headers({
    'x-baci-santa-merchant-slug': 'ogabassey',
    'Content-Type': 'application/vnd.baci.storefront-agent-ui+json',
  });
  const fetchReply = jest.fn().mockResolvedValue({
    ok: true,
    status: 200,
    headers,
    text: async () => JSON.stringify({ version: 1, text, events: [] }),
  });
  global.fetch = fetchReply;
  let history: ChatMessage[] = [];
  function ask(messageText: string) {
    return requestChatReply({
      createMessageId: (prefix) => prefix,
      history,
      messageText,
      onReply: jest.fn(),
      santaMode: false,
      scrollToBottom: jest.fn(),
      setIsLoading: jest.fn(),
      setMessages: (update) => {
        history = typeof update === 'function' ? update(history) : update;
      },
    });
  }

  await ask('Tell me about the iPhone 11');
  expect(history[0]?.text).toBe(text);
  await ask('How much is it?');
  const followUp = JSON.parse(fetchReply.mock.calls[1][1].body);
  expect(followUp.messages).toEqual([
    { role: 'assistant', content: text.slice(0, maxMessageLength) },
    { role: 'user', content: 'How much is it?' },
  ]);
});

it('keeps the latest storefront shopping state outside the visible conversation', async () => {
  const exchange = { previous: '%7Bprevious%7D', next: '%7Bnext%7D' };
  const { messages, send } = await request(
    'ogabassey',
    false,
    'What about the 256GB one?',
    undefined,
    exchange
  );
  expect(send.mock.calls[0][1].headers).toMatchObject({
    'x-baci-shopping-state': exchange.previous,
  });
  expect(messages[0]).toMatchObject({
    shoppingState: exchange.next,
    text: 'Here is your price.',
  });
  expect(send.mock.calls[0][1].body).not.toContain(exchange.previous);
  expect(send.mock.calls[0][1].body).not.toContain('123,456.78');
});

it.each([
  'phone',
  'fast',
] as const)('keeps an attested %s catalog timeout out of the shopping history', async (unavailable) => {
  const shopping = { previous: '%7Bprevious%7D', next: '', unavailable };
  const { messages } = await request(
    'ogabassey',
    false,
    undefined,
    undefined,
    shopping
  );
  expect(messages[0]).toMatchObject({
    id: 'error',
    text: 'Here is your price.',
  });
});

it.each([
  ['Thanks!', true],
  ['Show me an iPhone 16 instead', false],
])('preserves earlier state only across a neutral turn: %s', async (interlude, retained) => {
  const previous = '%7Bprevious%7D';
  const { send } = await request(
    'ogabassey',
    false,
    'How much is it?',
    undefined,
    {
      previous,
      next: '',
      interlude,
    }
  );
  expect(send.mock.calls[0][1].headers['x-baci-shopping-state']).toBe(
    retained ? previous : undefined
  );
});

it.each([
  '%7Bnew256GB%7D',
  undefined,
])('uses state from an unavailable reply only when the server supplied it: %s', async (updatedState) => {
  const previous = '%7Bold128GB%7D';
  const fetchReply = jest.fn().mockResolvedValue({
    ok: true,
    status: 200,
    headers: new Headers({ 'x-baci-santa-merchant-slug': 'ogabassey' }),
    text: async () => 'Here is the current price.',
  });
  global.fetch = fetchReply;
  await requestChatReply({
    createMessageId: (prefix) => `${prefix}-next`,
    history: [
      {
        id: 'ai-128',
        role: 'model',
        text: 'The 128 GB choice.',
        timestamp: new Date(),
        shoppingState: previous,
      },
      {
        id: 'user-256',
        role: 'user',
        text: 'Do you have the 256 GB one?',
        timestamp: new Date(),
      },
      {
        id: 'error-256',
        role: 'model',
        text: 'I couldn’t check the catalog right now.',
        timestamp: new Date(),
        shoppingState: updatedState,
      },
    ],
    messageText: 'How much is it?',
    onReply: jest.fn(),
    santaMode: false,
    scrollToBottom: jest.fn(),
    setIsLoading: jest.fn(),
    setMessages: jest.fn(),
  });
  const payload = fetchReply.mock.calls[0][1];
  expect(payload.headers['x-baci-shopping-state']).toBe(
    updatedState ?? previous
  );
  expect(payload.body).not.toContain('couldn’t check the catalog');
});

it('resumes the handover checkpoint while excluding every staff-only turn from requests', () => {
  const checkpoint = 'ek1.02020202-2222-4444-8888-123456789012';
  const entry = { timestamp: new Date(), role: 'model' as const };
  const history: ChatMessage[] = [
    { ...entry, id: 'ai-1', text: 'Your pick', shoppingState: 'old' },
    {
      ...entry,
      id: 'ai-2',
      text: 'Staff handover',
      supportOnly: true,
      shoppingState: checkpoint,
    },
    {
      ...entry,
      id: 'user-3',
      role: 'user',
      text: 'Private comment',
      supportOnly: true,
    },
    { ...entry, id: 'ai-4', text: 'Staff answer', supportOnly: true },
  ];
  const { previous, requestBody } = chatRequestHistory(
    history,
    'How much now?'
  );
  expect(previous).toBe(checkpoint);
  expect(JSON.stringify(requestBody)).not.toMatch(/Staff|Private/);
  expect(JSON.stringify(supportHistory(history, 'How much now?'))).not.toMatch(
    /Staff|Private/
  );
});

it('resets the next request after a verified service boundary', async () => {
  const headers = new Headers({
    'x-baci-santa-merchant-slug': 'ogabassey',
    'x-baci-chat-boundary': 'service-complete',
  });
  const send = jest.fn().mockResolvedValue({
    ok: true,
    status: 200,
    headers,
    text: async () => 'Open Orders',
  });
  global.fetch = send;
  let history: ChatMessage[] = [];
  const ask = (messageText: string) =>
    requestChatReply({
      createMessageId: (prefix) => prefix,
      history,
      messageText,
      onReply: jest.fn(),
      santaMode: false,
      scrollToBottom: jest.fn(),
      setIsLoading: jest.fn(),
      setMessages: (update) => {
        history = typeof update === 'function' ? update(history) : update;
      },
    });
  await ask('Where is my order?');
  await ask('Show me laptops');
  expect(JSON.parse(send.mock.calls[1][1].body).messages).toEqual([
    { role: 'user', content: 'Show me laptops' },
  ]);
});

it('carries the exact quoted option into follow-ups and support history', () => {
  const variantId = 'eeeeeeee-4444-4444-8444-444444444444';
  const history: ChatMessage[] = [
    {
      id: 'answer',
      role: 'model',
      text: 'Here is size 42.',
      timestamp: new Date(),
      events: [
        {
          type: 'present_products',
          intent: 'discover',
          title: 'Shoes',
          products: [
            {
              id: 'shoe',
              name: 'Canvas shoe',
              slug: 'canvas-shoe',
              price: 47000,
              brand: null,
              category: 'Shoes',
              description: null,
              imageUrl: null,
              hasVariants: true,
              manageStock: true,
              stock: 2,
              selection: { variant_id: variantId },
            },
          ],
        },
      ],
    },
  ];
  for (const messages of [
    chatRequestHistory(history, 'Is it in stock?').requestBody.messages,
    supportHistory(history, 'Is it in stock?'),
  ]) {
    expect(messages[0]?.content).toContain(
      JSON.stringify({ variantId }).slice(1, -1)
    );
    expect(messages[0]?.content).not.toContain('47000');
  }
});
