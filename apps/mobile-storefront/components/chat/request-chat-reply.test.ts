import { requestChatReply } from './request-chat-reply';
import type { ChatMessage } from './types';

jest.mock('expo-haptics', () => ({
  notificationAsync: jest.fn().mockResolvedValue(undefined),
  NotificationFeedbackType: { Success: 'success' },
}));

jest.mock('@/lib/config', () => ({ CONFIG: { MERCHANT_SLUG: 'ogabassey' } }));

const originalFetch = global.fetch;
afterEach(() => {
  global.fetch = originalFetch;
});

async function request(tenant?: string) {
  const body = jest.fn(async () => 'Another store’s iPhone price');
  global.fetch = jest.fn().mockResolvedValue({
    ok: true,
    status: 200,
    text: body,
    headers: new Headers(
      tenant ? { 'x-baci-santa-merchant-slug': tenant } : {}
    ),
  });
  let messages: ChatMessage[] = [];
  await requestChatReply({
    createMessageId: (prefix) => prefix,
    history: [],
    messageText: 'How much is iPhone 11?',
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
    text: 'Another store’s iPhone price',
  });
});
