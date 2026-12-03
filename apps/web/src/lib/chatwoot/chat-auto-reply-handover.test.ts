import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  post: vi.fn(),
  status: vi.fn(),
  snapshot: vi.fn(),
  labels: vi.fn(),
  alert: vi.fn(),
}));
vi.mock('./chat-auto-reply-client', () => ({
  postAssistantMessage: mocks.post,
  setConversationStatus: mocks.status,
  setConversationLabels: mocks.labels,
  getConversationSnapshot: mocks.snapshot,
}));
vi.mock('./chat-handover-alert', () => ({
  alertMerchantOfHandover: mocks.alert,
}));

import { handOver } from './chat-auto-reply-handover';

const binding = {
  merchantId: '11111111-1111-4111-8111-111111111111',
  accountId: 2,
  inboxId: 20,
  apiAccessToken: 'synthetic-agent-token-aaaa',
  botApiAccessToken: 'synthetic-bot-token-bbbb',
  apiOrigin: 'https://chat.example.test',
};
const event = {
  event: 'message_created' as const,
  id: 100,
  message_type: 'incoming',
  private: false,
  content: 'hello',
  account: { id: 2 },
  inbox: { id: 20 },
  conversation: { id: 7, status: 'pending', labels: [] },
  sender: { name: 'Ada', type: 'contact' },
};
const publicPosts = () =>
  mocks.post.mock.calls.filter(([, message]) => !message.isPrivate);

beforeEach(() => {
  vi.clearAllMocks();
  mocks.post.mockResolvedValue(true);
  mocks.status.mockResolvedValue(true);
  mocks.labels.mockResolvedValue(true);
  mocks.alert.mockResolvedValue('notified');
  mocks.snapshot.mockResolvedValue({ status: 'pending', labels: [] });
});

describe('handOver', () => {
  it('tells the customer, notes the reason and alerts the merchant', async () => {
    expect(await handOver(binding, event, 'the customer asked')).toBe(
      'handed_over'
    );
    expect(publicPosts()).toHaveLength(1);
    expect(mocks.post).toHaveBeenCalledWith(binding, {
      conversationId: 7,
      content: 'Assistant handed this over: the customer asked.',
      isPrivate: true,
    });
    expect(mocks.alert).toHaveBeenCalledOnce();
  });

  it('sends its own customer words instead of the standard ones', async () => {
    await handOver(binding, event, 'a Santa wish', {
      customerMessage: 'The elves will look at your wish.',
    });
    expect(publicPosts()).toEqual([
      [
        binding,
        { conversationId: 7, content: 'The elves will look at your wish.' },
      ],
    ]);
    expect(mocks.alert).toHaveBeenCalledOnce();
  });

  it('skips when a person already has the chat', async () => {
    mocks.snapshot.mockResolvedValue({ status: 'open', labels: [] });
    expect(await handOver(binding, event, 'x')).toBe('skipped');
    expect(mocks.post).not.toHaveBeenCalled();
  });

  it('tells nobody when the queue move fails', async () => {
    mocks.status.mockResolvedValue(false);
    expect(await handOver(binding, event, 'x')).toBe('failed');
    expect(mocks.post).not.toHaveBeenCalled();
  });

  it('bugfix: tells the team when the shopper did not get the handover words', async () => {
    mocks.post.mockImplementation(async (_binding, message) =>
      Boolean(message.isPrivate)
    );
    expect(
      await handOver(binding, event, 'a Santa wish', {
        customerMessage: 'An elf will pick it up.',
      })
    ).toBe('handed_over');
    const note = mocks.post.mock.calls.find(([, m]) => m.isPrivate)?.[1];
    expect(note.content).toContain(
      'The customer did not receive the handover message, so please reply to them.'
    );
    expect(mocks.alert).toHaveBeenCalledOnce();
  });

  it('sends a neutral line, and nothing else, when the move fails', async () => {
    mocks.status.mockResolvedValue(false);
    expect(
      await handOver(binding, event, 'x', { ifMoveFails: 'Tell me more.' })
    ).toBe('failed');
    expect(mocks.post.mock.calls).toEqual([
      [binding, { conversationId: 7, content: 'Tell me more.' }],
    ]);
  });

  it('posts no fallback when a person took the chat during the failed move', async () => {
    mocks.status.mockResolvedValue(false);
    mocks.snapshot
      .mockResolvedValueOnce({ status: 'pending', labels: [] })
      .mockResolvedValue({ status: 'open', labels: [] });
    await handOver(binding, event, 'x', { ifMoveFails: 'Tell me more.' });
    expect(mocks.post).not.toHaveBeenCalled();
  });
});
