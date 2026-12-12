import { beforeEach, expect, it, vi } from 'vitest';
import { handOverCheckout } from './checkout-handoff';

const mocks = vi.hoisted(() => ({ post: vi.fn(), status: vi.fn() }));
vi.mock('./chat-auto-reply-client', () => ({
  postAssistantMessage: mocks.post,
  setConversationStatus: mocks.status,
  getConversationSnapshot: async () => ({ status: 'pending', labels: [] }),
  setConversationLabels: vi.fn(),
}));
vi.mock('@/ai/chat-auto-reply', () => ({ generateChatAutoReply: vi.fn() }));
vi.mock('./chat-handover-alert', () => ({
  alertMerchantOfHandover: async () => {},
}));
beforeEach(() => {
  vi.clearAllMocks();
});
const binding = {
  merchantId: '11111111-1111-4111-8111-111111111111',
  accountId: 2,
  inboxId: 20,
  apiAccessToken: 'synthetic-agent-token-aaaa',
  botApiAccessToken: 'synthetic-bot-token-bbbb',
  apiOrigin: 'https://chat.example.test',
};

const store = {
  merchantId: binding.merchantId,
  inboxId: binding.inboxId,
  origin: 'https://shop.example.test',
  websiteToken: 'synthetic-widget',
};

it('rejects mismatched checkout sessions or staff inboxes', async () => {
  for (const wrong of [
    { inboxId: binding.inboxId + 1 },
    { merchantId: 'other' },
    { origin: 'https://other.example' },
    { websiteToken: 'other' },
  ]) {
    expect(
      await handOverCheckout(
        binding,
        { binding: store, state: { ...store, ...wrong } },
        7
      )
    ).toBe('skipped');
  }
  for (const wrong of [{ inboxId: 12 }, { merchantId: 'other' }]) {
    expect(
      await handOverCheckout(
        { ...binding, ...wrong },
        { binding: store, state: store },
        7
      )
    ).toBe('skipped');
  }
  expect(mocks.status).not.toHaveBeenCalled();
});

it.each([
  true,
  false,
])('routes the storefront to its distinct Chatwoot server and only confirms a successful transfer (moved: %s)', async (moved) => {
  mocks.status.mockResolvedValueOnce(moved);
  expect(
    await handOverCheckout(binding, { binding: store, state: store }, 7)
  ).toBe(moved ? 'handed_over' : 'failed');
  expect(mocks.post).toHaveBeenCalledTimes(moved ? 2 : 0);
});
