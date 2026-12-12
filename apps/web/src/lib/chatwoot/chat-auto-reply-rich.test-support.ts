import { beforeEach, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  generate: vi.fn(),
  history: vi.fn(),
  latest: vi.fn(),
  post: vi.fn(),
  status: vi.fn(),
  labels: vi.fn(),
  snapshot: vi.fn(),
  prepareCards: vi.fn(),
}));
vi.mock('./chat-handover-alert', () => ({
  alertMerchantOfHandover: vi.fn().mockResolvedValue('notified'),
}));
vi.mock('@/ai/chat-auto-reply', () => ({
  generateChatAutoReply: mocks.generate,
}));
vi.mock('./chat-auto-reply-history', () => ({
  loadChatAutoReplyHistory: mocks.history,
  isLatestChatMessage: mocks.latest,
}));
vi.mock('./chat-auto-reply-client', () => ({
  postAssistantMessage: mocks.post,
  setConversationStatus: mocks.status,
  setConversationLabels: mocks.labels,
  getConversationSnapshot: mocks.snapshot,
}));
vi.mock(import('./prepare-product-cards'), async (importOriginal) => ({
  ...(await importOriginal()),
  prepareChatwootProductCards: mocks.prepareCards,
}));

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
  content: 'Compare iPhone 13 and Samsung Galaxy S24',
  account: { id: 2 },
  inbox: { id: 20 },
  conversation: { id: 7, status: 'pending', labels: ['vip'] },
  sender: { name: 'Ada', type: 'contact' },
};

beforeEach(() => {
  vi.clearAllMocks();
  mocks.history.mockResolvedValue([]);
  mocks.latest.mockReset().mockResolvedValue(true);
  mocks.post.mockResolvedValue(true);
  mocks.status.mockResolvedValue(true);
  mocks.labels.mockResolvedValue(true);
  mocks.snapshot.mockResolvedValue({ status: 'pending', labels: ['vip'] });
  mocks.prepareCards.mockImplementation(async (_merchantId, cards) => cards);
});

export const richReplyFixture = { binding, event, mocks, runChatAutoReply };
