import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ rpc: vi.fn(), notify: vi.fn() }));
vi.mock('server-only', () => ({}));
vi.mock('@/lib/supabase/anon', () => ({
  createAnonClient: () => ({ rpc: mocks.rpc }),
}));
vi.mock('@/lib/expo-push-core', () => ({
  notifyMerchantWithStore: mocks.notify,
}));
vi.mock('@/lib/expo-push-lazy-client', () => ({
  createLazyExpoGetter: () => () => ({}),
}));

import { sendChatEventPush } from './chat-event-push';

const env = {
  EKAETTE_CHAT_EVENT_RPC_SECRET: 'synthetic-chat-event-secret-0123456789abcdef',
} as unknown as NodeJS.ProcessEnv;
const input = {
  merchantId: 'c4a70000-0000-4000-8000-0000000000b1',
  eventKey: 'chat-msg-2-128',
  conversationId: 21,
  customerName: 'Ada',
  preview: 'Is it in stock?',
};
/** The title and body the phone would show. */
const shown = () => mocks.notify.mock.calls[0].slice(2, 4);

beforeEach(() => {
  vi.clearAllMocks();
  mocks.rpc.mockResolvedValue({ data: true, error: null });
  mocks.notify.mockResolvedValue({ sent: 1, failed: 0, errors: [] });
});

describe('chat push wording', () => {
  it('reads like a chat app: the name, then what they wrote', async () => {
    await sendChatEventPush(input, env);
    expect(shown()).toEqual(['Ada', 'Is it in stock?']);
  });

  it('keeps a named customer as the title when they sent no text', async () => {
    await sendChatEventPush({ ...input, preview: '' }, env);
    expect(shown()).toEqual(['Ada', 'Sent you a message. Tap to reply.']);
  });

  it.each([
    ['message', 'New message'],
    ['handover', 'A customer is asking for you'],
    ['follow_up', 'Time to follow up'],
  ] as const)('never titles a %s push with an anonymous visitor name', async (kind, title) => {
    await sendChatEventPush(
      { ...input, customerName: 'withered-sun-554', kind },
      env
    );
    expect(shown()[0]).toBe(title);
  });

  it('keeps what an anonymous visitor wrote as the body', async () => {
    await sendChatEventPush({ ...input, customerName: 'customer' }, env);
    expect(shown()).toEqual(['New message', 'Is it in stock?']);
  });
});
