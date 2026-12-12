import { beforeEach, expect, it, vi } from 'vitest';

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

it('never transfers a checkout from a different inbox or origin', async () => {
  const { handOverCheckout } = await import('./checkout-handoff');
  for (const wrong of [
    { inboxId: binding.inboxId + 1 },
    { origin: 'https://other.example' },
  ]) {
    expect(
      await handOverCheckout(
        binding,
        {
          merchantId: binding.merchantId,
          inboxId: binding.inboxId,
          origin: binding.apiOrigin,
          ...wrong,
        },
        7
      )
    ).toBe('skipped');
  }
  expect(mocks.status).not.toHaveBeenCalled();
});

it.each([
  true,
  false,
])('notifies only after a successful checkout handover (moved: %s)', async (moved) => {
  const { handOverCheckout } = await import('./checkout-handoff');
  mocks.status.mockResolvedValueOnce(moved);
  expect(
    await handOverCheckout(
      binding,
      {
        merchantId: binding.merchantId,
        inboxId: binding.inboxId,
        origin: binding.apiOrigin,
      },
      7
    )
  ).toBe(moved ? 'handed_over' : 'failed');
  expect(mocks.post).toHaveBeenCalledTimes(moved ? 2 : 0);
});
