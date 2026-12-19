import { beforeEach, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  generate: vi.fn(),
  history: vi.fn(),
  latest: vi.fn(),
  post: vi.fn(),
  status: vi.fn(),
  labels: vi.fn(),
  snapshot: vi.fn(),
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

import {
  recordMerchantTakeover as recordMerchantTakeoverImpl,
  runChatAutoReply as runChatAutoReplyImpl,
} from './chat-auto-reply';
export const recordMerchantTakeover = recordMerchantTakeoverImpl;
export const runChatAutoReply = runChatAutoReplyImpl;

const binding = {
  merchantId: '11111111-1111-4111-8111-111111111111',
  accountId: 2,
  inboxId: 20,
  apiAccessToken: 'synthetic-agent-token-aaaa',
  botApiAccessToken: 'synthetic-bot-token-bbbb',
  apiOrigin: 'https://chat.example.test',
};

function event(overrides: Record<string, unknown> = {}) {
  return {
    event: 'message_created' as const,
    id: 100,
    message_type: 'incoming',
    private: false,
    content: 'Do you have the Demo Phone X?',
    account: { id: 2 },
    inbox: { id: 20 },
    conversation: { id: 7, status: 'pending', labels: ['vip'] },
    sender: { name: 'Ada', type: 'contact' },
    ...overrides,
  };
}

const draft = (over: Record<string, unknown> = {}) => ({
  ok: true as const,
  reply: {
    reply: 'Yes, it is in stock.',
    confidence: 0.9,
    needsHuman: false,
    ...over,
  },
});

function requestHandoff() {
  mocks.generate.mockResolvedValueOnce(draft({ needsHuman: true, reply: '' }));
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.history.mockResolvedValue([]);
  mocks.latest.mockResolvedValue(true);
  mocks.post.mockResolvedValue(true);
  mocks.status.mockResolvedValue(true);
  mocks.labels.mockResolvedValue(true);
  mocks.generate.mockResolvedValue(draft());
  mocks.snapshot.mockResolvedValue({ status: 'pending', labels: ['vip'] });
});

export { binding, draft, event, mocks, requestHandoff };
