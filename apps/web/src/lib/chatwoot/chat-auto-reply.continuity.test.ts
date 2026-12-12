import { beforeEach, expect, it, vi } from 'vitest';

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

import { runChatAutoReply } from './chat-auto-reply';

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

it('keeps a checkout name local and preserves the outstanding prompt', async () => {
  const { generateKeyPairSync } = await import('node:crypto');
  const { issueChatCustomerLinkToken } = await import(
    './chat-customer-link-token'
  );
  vi.stubEnv(
    'EKAETTE_CONTINUITY_KEYS',
    JSON.stringify({ [binding.merchantId]: 'a'.repeat(48) })
  );
  vi.stubEnv('EKAETTE_CONTINUITY_ORIGIN', 'https://voice.example.org');
  vi.stubEnv('EKAETTE_CHATWOOT_CHALLENGE_ISSUER', 'https://example.org');
  vi.stubEnv(
    'EKAETTE_CHATWOOT_CHALLENGE_PRIVATE_KEY',
    generateKeyPairSync('rsa', { modulusLength: 2048 })
      .privateKey.export({ format: 'pem', type: 'pkcs8' })
      .toString()
  );
  const token = await issueChatCustomerLinkToken({
    merchantId: binding.merchantId,
    customerId: '22222222-2222-4222-8222-222222222222',
    continuitySubject: 'a'.repeat(64),
  });
  const snapshot = {
    status: 'pending',
    id: 7,
    labels: [],
    inbox_id: 20,
    account_id: 2,
    custom_attributes: { baci_customer_link: token },
  };
  mocks.snapshot.mockResolvedValue(snapshot);
  const send = vi
    .fn()
    .mockImplementation(async () => Response.json({ context: 'green' }));
  vi.stubGlobal('fetch', send);
  try {
    mocks.history.mockResolvedValueOnce([
      { role: 'assistant', content: '', checkoutNameRequested: true },
    ]);
    await runChatAutoReply(binding, event({ content: 'Sample Customer' }));
    expect(send).not.toHaveBeenCalled();
    expect(
      mocks.generate.mock.calls[0][0].history.at(-1).checkoutNameRequested
    ).toBe(true);
    for (const content of [
      'What is your surname?',
      'Who is the beneficiary?',
    ]) {
      mocks.history.mockResolvedValueOnce([{ role: 'assistant', content }]);
      await runChatAutoReply(binding, event({ content: 'Sample Customer' }));
      expect(send).not.toHaveBeenCalled();
    }
    mocks.history.mockResolvedValueOnce(null);
    await runChatAutoReply(binding, event({ content: 'Sample Customer' }));
    expect(send).not.toHaveBeenCalled();
    mocks.history.mockResolvedValueOnce(
      Array.from({ length: 8 }, (_, index) => ({
        role: 'user',
        content: `Turn ${index}`,
      }))
    );
    const renewed = await issueChatCustomerLinkToken(
      {
        merchantId: binding.merchantId,
        customerId: '22222222-2222-4222-8222-222222222222',
        continuitySubject: 'a'.repeat(64),
      },
      { now: new Date(Date.now() - 3000) }
    );
    mocks.snapshot.mockResolvedValueOnce(snapshot).mockResolvedValueOnce({
      ...snapshot,
      custom_attributes: { baci_customer_link: renewed },
    });
    expect(await runChatAutoReply(binding, event())).toBe('replied');
    const generation = mocks.generate.mock.calls.at(-1)?.[0];
    const plannerWindow = [
      ...generation.history,
      { role: 'user', content: generation.question },
    ].slice(-8);
    expect(plannerWindow[0].continuityHint).toBe(true);
    expect(plannerWindow[0].content).toContain('green');
    expect(plannerWindow.at(-2).content).toBe('Turn 7');
    send.mockClear();
    mocks.post.mockClear();
    mocks.snapshot
      .mockResolvedValueOnce(snapshot)
      .mockResolvedValueOnce({ ...snapshot, custom_attributes: {} });
    expect(await runChatAutoReply(binding, event())).toBe('skipped');
    expect(send).toHaveBeenCalledTimes(1);
    expect(mocks.post).not.toHaveBeenCalled();
  } finally {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  }
});
