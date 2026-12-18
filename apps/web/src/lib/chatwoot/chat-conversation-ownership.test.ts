import { expect, it, vi } from 'vitest';
import { chatConversationOwnership } from './chat-conversation-ownership';

const mocks = vi.hoisted(() => ({
  status: vi.fn(),
  post: vi.fn(),
  snapshot: vi.fn(),
  labels: vi.fn(),
}));
vi.mock('./chat-auto-reply-client', () => ({
  getConversationSnapshot: mocks.snapshot,
  setConversationStatus: mocks.status,
  postAssistantMessage: mocks.post,
  setConversationLabels: mocks.labels,
}));
vi.mock('./chat-handover-alert', () => ({ alertMerchantOfHandover: vi.fn() }));
const binding = {
  merchantId: '11111111-1111-4111-8111-111111111111',
  accountId: 2,
  inboxId: 20,
  apiAccessToken: 'synthetic-agent-token-aaaa',
  botApiAccessToken: 'synthetic-bot-token-bbbb',
  apiOrigin: 'https://chat.example.test',
};
it.each([
  'open',
  'resolved',
  'snoozed',
])('does not transfer a conversation already marked %s', async (status) => {
  mocks.snapshot.mockResolvedValueOnce({ status, labels: [] });
  expect(
    await chatConversationOwnership.transferToStaff(
      binding,
      7,
      'checkout',
      'synthetic'
    )
  ).toBe('skipped');
  expect(mocks.status).not.toHaveBeenCalled();
  expect(mocks.post).not.toHaveBeenCalled();
});
