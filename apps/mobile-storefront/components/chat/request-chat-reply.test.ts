import { CHAT_REQUEST_TIMEOUT_MS } from './constants';
import { requestChatReply } from './request-chat-reply';
import { request } from './request-chat-reply.fixture';
import { fulfilSantaCartActions } from './santa-cart';
import type { ChatMessage } from './types';

jest.mock('@/lib/config', () => ({ CONFIG: { MERCHANT_SLUG: 'ogabassey' } }));
jest.mock('expo/fetch', () => ({
  fetch: (...args: Parameters<typeof fetch>) => global.fetch(...args),
}));

jest.mock('./santa-cart', () => ({ fulfilSantaCartActions: jest.fn() }));
jest.mock('@/lib/logger', () => {
  const warn = jest.fn();
  return {
    createLogger: () => ({
      warn,
      info: jest.fn(),
      error: jest.fn(),
      debug: jest.fn(),
    }),
  };
});
const mockWarn = jest.requireMock('@/lib/logger').createLogger('test').warn;

const originalFetch = global.fetch;
afterEach(() => {
  global.fetch = originalFetch;
  mockWarn.mockClear();
  jest.mocked(fulfilSantaCartActions).mockClear();
});

it('keeps verified cards and logs only the size of an oversized state', async () => {
  const { messages } = await request('ogabassey', true, undefined, undefined, {
    previous: '%7Bprevious%7D',
    next: 'x'.repeat(3501),
  });
  expect(messages[0]?.shoppingState).toBeUndefined();
  expect(messages[0]?.events).toHaveLength(1);
  expect(messages[0]?.text).toBe('Here is an iPhone - in stock.');
  expect(mockWarn).toHaveBeenCalledWith(
    'Shopping reply state exceeded the mobile limit',
    { length: 3501 }
  );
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

it('rejects a foreign storefront response before reading its text', async () => {
  const { body, messages } = await request('another-store');
  expect(body).not.toHaveBeenCalled();
  expect(messages[0]).toMatchObject({ id: 'error' });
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

it('keeps support for verified legacy text responses', async () => {
  const { messages } = await request('ogabassey');
  expect(messages[0]).toMatchObject({
    id: 'ai',
    text: 'Here is your price.',
  });
});

it.each([
  false,
  true,
])('rejects unsigned shopping replies (rich=%s) before reading the body', async (rich) => {
  const { body, messages } = await request(undefined, rich);
  expect(body).not.toHaveBeenCalled();
  expect(messages[0]).toMatchObject({ id: 'error' });
});

it('still renders cards when the storefront is verified', async () => {
  expect((await request('ogabassey', true)).messages[0].events).toHaveLength(1);
});

it('requests product-page-only cards in regular mobile chat', async () => {
  const { send } = await request('ogabassey', true);
  expect(send.mock.calls[0][1].headers['x-baci-chat-view-only-cart']).toBe('1');
});

it('caps the latest turn to the same limit as the history', async () => {
  const { send } = await request('ogabassey', false, 'x'.repeat(10001));
  expect(JSON.parse(send.mock.calls[0][1].body).messages[0].content).toBe(
    'x'.repeat(10000)
  );
});

it('keeps displayed card references in the next request without retaining price claims in the references', async () => {
  const { messages } = await request('ogabassey', true);
  const fetchReply = jest.fn().mockResolvedValue({
    ok: true,
    status: 200,
    headers: new Headers({ 'x-baci-santa-merchant-slug': 'ogabassey' }),
    text: async () => 'The iPhone.',
  });
  global.fetch = fetchReply;
  await requestChatReply({
    createMessageId: (prefix) => prefix,
    history: [
      { id: 'welcome', role: 'model', text: 'Hello!', timestamp: new Date(0) },
      ...messages.map((message) => ({
        ...message,
        text: 'In stock at ₦250000.\n\nThe wider lens is better for group photos.',
      })),
    ],
    messageText: 'Which one is in stock?',
    onReply: jest.fn(),
    santaMode: false,
    scrollToBottom: jest.fn(),
    setIsLoading: jest.fn(),
    setMessages: jest.fn(),
  });
  const body = JSON.parse(fetchReply.mock.calls[0][1].body);
  expect(body.messages).toHaveLength(2);
  expect(body.messages[0].content).toContain(
    'Previously displayed product cards'
  );
  expect(body.messages[0].content).toContain(
    '{"id":"iphone","name":"iPhone 11"}'
  );
  expect(body.messages[0].content).not.toContain('250000');
  expect(body.messages[0].content).toContain(
    'The wider lens is better for group photos.'
  );
});

it('rejects oversized Santa replies before executing cart directives', async () => {
  const reply = `${'x'.repeat(256_001)} ACTION:ADD_TO_CART|PRODUCT:Phone|PRICE:450000`;
  const { messages } = await request(
    'ogabassey',
    false,
    'Grant my wish',
    reply
  );
  expect(messages[0]).toMatchObject({ id: 'error' });
  expect(fulfilSantaCartActions).not.toHaveBeenCalled();
});

it('shows verified Santa text and strips cart directives from the transcript', async () => {
  const reply =
    'Granted ACTION:ADD_TO_CART|PRODUCT:Phone|PRICE:450000 and ACTION:ADD_TO_CART|PRODUCT:Case|PRICE:12,000NGN.';
  const { messages } = await request(
    'ogabassey',
    false,
    'Grant two wishes',
    reply
  );
  expect(fulfilSantaCartActions).toHaveBeenCalledTimes(1);
  expect(fulfilSantaCartActions).toHaveBeenCalledWith({
    expectedMerchantSlug: 'ogabassey',
    resolvedMerchantSlug: 'ogabassey',
    signal: expect.any(AbortSignal),
    text: reply,
  });
  expect(messages[0].text).toBe('Granted and');
});

it.each([
  'winter-store',
  undefined,
])('rejects Santa replies without the verified storefront (%s)', async (tenant) => {
  const { body, messages } = await request(
    tenant,
    false,
    'Add the phone',
    'Your phone costs ₦450,000. ACTION:ADD_TO_CART|PRODUCT:Phone|PRICE:450000'
  );
  expect(body).not.toHaveBeenCalled();
  expect(fulfilSantaCartActions).not.toHaveBeenCalled();
  expect(messages[0]).toMatchObject({ id: 'error' });
});

it('does not retry an empty reply after its original deadline has expired', async () => {
  jest.useFakeTimers();
  try {
    const send = jest.fn().mockResolvedValue({
      ok: true,
      headers: new Headers({ 'x-baci-santa-merchant-slug': 'ogabassey' }),
      text: async () => {
        jest.advanceTimersByTime(CHAT_REQUEST_TIMEOUT_MS);
        return '';
      },
    });
    global.fetch = send;
    const onReply = jest.fn();
    await requestChatReply({
      createMessageId: (prefix) => prefix,
      history: [],
      messageText: 'Price?',
      onReply,
      santaMode: false,
      scrollToBottom: jest.fn(),
      setIsLoading: jest.fn(),
      setMessages: jest.fn(),
    });
    expect(send).toHaveBeenCalledTimes(1);
    expect(onReply).not.toHaveBeenCalled();
  } finally {
    jest.useRealTimers();
  }
});

it('retries an empty reply with the same bounded conversation history', async () => {
  const attestation = new Headers({
    'x-baci-santa-merchant-slug': 'ogabassey',
  });
  const send = jest
    .fn()
    .mockResolvedValueOnce({
      ok: true,
      headers: attestation,
      text: async () => ' ',
    })
    .mockResolvedValueOnce({
      ok: true,
      headers: attestation,
      text: async () => 'Verified reply',
    });
  global.fetch = send;
  const history: ChatMessage[] = Array.from({ length: 55 }, (_, index) => ({
    id: `turn-${index}`,
    role: 'user',
    text: `Turn ${index}`,
    timestamp: new Date(index),
  }));
  const onReply = jest.fn();
  await requestChatReply({
    createMessageId: (prefix) => prefix,
    history,
    messageText: 'Next question',
    onReply,
    santaMode: false,
    scrollToBottom: jest.fn(),
    setIsLoading: jest.fn(),
    setMessages: jest.fn(),
  });
  expect(send).toHaveBeenCalledTimes(2);
  const body = send.mock.calls[0][1].body;
  expect(send.mock.calls[1][1].body).toBe(body);
  const sent = JSON.parse(body).messages;
  expect(sent).toHaveLength(50);
  expect(sent[0].content).toBe('Turn 6');
  expect(sent[49].content).toBe('Next question');
  expect(onReply).toHaveBeenCalledTimes(1);
});
