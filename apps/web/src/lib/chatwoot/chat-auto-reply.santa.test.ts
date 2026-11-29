import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  history: vi.fn(),
  generate: vi.fn(),
  post: vi.fn(),
  status: vi.fn(),
  alert: vi.fn(),
}));
vi.mock('./chat-handover-alert', () => ({
  alertMerchantOfHandover: mocks.alert,
}));
vi.mock('@/ai/chat-auto-reply', () => ({
  generateChatAutoReply: mocks.generate,
}));
vi.mock('./chat-auto-reply-history', () => ({
  loadChatAutoReplyHistoryWithStatus: mocks.history,
  isLatestChatMessage: vi.fn().mockResolvedValue(true),
}));
vi.mock('./chat-auto-reply-client', () => ({
  postAssistantMessage: mocks.post,
  setConversationStatus: mocks.status,
  setConversationLabels: vi.fn().mockResolvedValue(true),
  getConversationSnapshot: vi
    .fn()
    .mockResolvedValue({ status: 'pending', labels: [] }),
}));

import {
  SANTA_ELF_HANDOVER_REPLY,
  SANTA_NEUTRAL_REPLY,
} from '@/ai/santa-wish-handover';
import { runChatAutoReply } from './chat-auto-reply';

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
  content: 'I wish for Demo Phone X at 90000',
  account: { id: 2 },
  inbox: { id: 20 },
  conversation: { id: 7, status: 'pending', labels: [] },
  sender: { name: 'Ada', type: 'contact' },
};
const offer = {
  productId: 'p-1',
  slug: 's',
  name: 'Demo Phone X',
  catalogPrice: 100000,
  grantedPrice: 90000,
  currency: 'NGN',
};
const reply = { reply: 'Deal!', confidence: 0.9, needsHuman: false };

beforeEach(() => {
  vi.clearAllMocks();
  mocks.history.mockResolvedValue({ turns: [], complete: true });
  mocks.post.mockResolvedValue(true);
  mocks.status.mockResolvedValue(true);
  mocks.alert.mockResolvedValue('notified');
});

describe('runChatAutoReply with Santa offers', () => {
  it('attaches verified offers to the outgoing message', async () => {
    mocks.generate.mockResolvedValue({ ok: true, reply, santaOffers: [offer] });
    expect(await runChatAutoReply(binding, event)).toBe('replied');
    expect(mocks.post).toHaveBeenCalledWith(binding, {
      conversationId: 7,
      content: 'Deal!',
      contentAttributes: { baci_santa_offers: [offer] },
    });
  });

  it('sends a plain message when there are no offers', async () => {
    mocks.generate.mockResolvedValue({ ok: true, reply, santaOffers: [] });
    await runChatAutoReply(binding, event);
    expect(mocks.post).toHaveBeenCalledWith(binding, {
      conversationId: 7,
      content: 'Deal!',
    });
  });

  it('hands a wish Santa asked about to the team, with the offer in a private note', async () => {
    mocks.generate.mockResolvedValue({
      ok: true,
      reply: { ...reply, reply: SANTA_ELF_HANDOVER_REPLY },
      santaOffers: [],
      santaHandover: {
        reason: 'the shopper asked Santa to check a lower price with the team',
        currency: 'NGN',
        productName: 'Demo Phone X',
        shopperOffer: 70000,
        catalogPrice: 100000,
      },
    });

    expect(await runChatAutoReply(binding, event)).toBe('handed_over');

    // The shopper hears Santa once; no second generic handover message.
    const publicPosts = mocks.post.mock.calls.filter(
      ([, msg]) => !msg.isPrivate
    );
    expect(publicPosts).toEqual([
      [binding, { conversationId: 7, content: SANTA_ELF_HANDOVER_REPLY }],
    ]);
    const note = mocks.post.mock.calls.find(([, msg]) => msg.isPrivate)?.[1];
    expect(note.content).toContain('Santa passed this wish to the team');
    expect(note.content).toContain('Nothing has been agreed');
    expect(note.content).toContain('Demo Phone X');
    expect(note.content).toContain('₦70,000');
    expect(note.content).toContain('₦100,000');
    expect(mocks.status).toHaveBeenCalledWith(binding, {
      conversationId: 7,
      status: 'open',
    });
    // The admin app hides private notes, so the push itself carries the wish.
    expect(mocks.alert).toHaveBeenCalledWith(
      expect.objectContaining({
        conversationId: 7,
        merchantId: binding.merchantId,
      }),
      {
        pushBody:
          'Santa wish: Demo Phone X at ₦70,000 (usual ₦100,000). Nothing agreed yet. Open the chat to answer.',
      }
    );
  });

  describe('bugfix: Santa promised the team before the chat was queued', () => {
    const teamResult = {
      ok: true,
      reply: { ...reply, reply: SANTA_ELF_HANDOVER_REPLY },
      santaOffers: [],
      santaHandover: {
        reason: 'the shopper asked Santa to check a lower price with the team',
        currency: 'NGN',
        productName: 'Demo Phone X',
        shopperOffer: 70000,
        catalogPrice: 100000,
      },
    };

    it('moves the chat to the team before telling the shopper', async () => {
      const order: string[] = [];
      mocks.status.mockImplementation(async () => {
        order.push('queued');
        return true;
      });
      mocks.post.mockImplementation(async (_binding, message) => {
        if (!message.isPrivate) order.push('told shopper');
        return true;
      });
      mocks.generate.mockResolvedValue(teamResult);
      await runChatAutoReply(binding, event);
      expect(order).toEqual(['queued', 'told shopper']);
    });

    it('sends only the neutral line when the queue move fails', async () => {
      mocks.status.mockResolvedValue(false);
      mocks.generate.mockResolvedValue(teamResult);
      expect(await runChatAutoReply(binding, event)).toBe('failed');
      expect(mocks.post.mock.calls).toEqual([
        [binding, { conversationId: 7, content: SANTA_NEUTRAL_REPLY }],
      ]);
      expect(mocks.alert).not.toHaveBeenCalled();
    });
  });

  it('treats a cut-off current message as a chat not read in full', async () => {
    mocks.history.mockResolvedValue({ turns: [], complete: true });
    mocks.generate.mockResolvedValue({ ok: true, reply, santaOffers: [] });
    await runChatAutoReply(binding, {
      ...event,
      content: 'a '.repeat(1100),
    });
    expect(mocks.generate).toHaveBeenCalledWith(
      expect.objectContaining({ historyComplete: false })
    );
  });

  it('tells the assistant when the earlier chat could not be read in full', async () => {
    mocks.history.mockResolvedValue({ turns: [], complete: false });
    mocks.generate.mockResolvedValue({ ok: true, reply, santaOffers: [] });
    await runChatAutoReply(binding, event);
    expect(mocks.generate).toHaveBeenCalledWith(
      expect.objectContaining({ historyComplete: false })
    );
  });
});
