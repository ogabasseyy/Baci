import { expect, it, vi } from 'vitest';
import { chatReplyFixture } from './chat-auto-reply.test-support';

const { generateChatAutoReply, mocks, input, reply } = chatReplyFixture;
const checkout = (content: string) => [
  { role: 'assistant' as const, content, checkoutNameRequested: true as const },
];
it('does not search the catalog with an incomplete name from a reworded checkout prompt', async () => {
  vi.stubEnv('EKAETTE_CHATWOOT_CHECKOUT_ENABLED', 'true');
  mocks.generate.mockResolvedValueOnce({ object: { checkoutName: null } });
  const result = await generateChatAutoReply({
    ...input,
    history: checkout('Whose name should appear here?'),
    question: 'Ada',
  });
  expect(mocks.search).not.toHaveBeenCalled();
  expect(result).toMatchObject({ ok: true, suggestions: ['review_checkout'] });
});
it('a structured shopping interruption stays off the private worker during checkout', async () => {
  const { generateKeyPairSync } = await import('node:crypto');
  const { privateKey } = generateKeyPairSync('ed25519');
  vi.stubEnv(
    'EKAETTE_PRIVATE_SIGNING_KEY',
    privateKey.export({ format: 'der', type: 'pkcs8' }).toString('base64')
  );
  const fetch = vi.fn().mockResolvedValue(new Response(null, { status: 204 }));
  vi.stubGlobal('fetch', fetch);
  try {
    vi.stubEnv('EKAETTE_CHATWOOT_CHECKOUT_ENABLED', 'true');
    mocks.generate
      .mockResolvedValueOnce({
        object: { checkoutName: null, shoppingQuestion: true },
      })
      .mockResolvedValueOnce({
        object: { ...reply, reply: 'The Demo Phone X is available.' },
      });
    await generateChatAutoReply({
      ...input,
      history: checkout('What’s your name and surname?'),
      question: 'Is the Demo Phone X available?',
    });
    expect(mocks.search).toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  } finally {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  }
});
it('removes email addresses before product search and generation', async () => {
  mocks.generate.mockResolvedValueOnce({ object: reply });
  await generateChatAutoReply({
    ...input,
    question:
      'Does the Demo Phone X support NFC? Reply to buyer@example.invalid.',
  });
  expect(mocks.search).toHaveBeenCalled();
  for (const helper of [mocks.search, mocks.generate])
    expect(JSON.stringify(helper.mock.calls)).not.toContain(
      'buyer@example.invalid'
    );
});

it('lets the customer leave the name step for staff without capturing a name', async () => {
  vi.stubEnv('EKAETTE_CHATWOOT_CHECKOUT_ENABLED', 'true');
  mocks.generate.mockResolvedValueOnce({
    object: { checkoutName: null, needsHuman: true },
  });
  const result = await generateChatAutoReply({
    ...input,
    history: checkout('Name?'),
    question: 'I need your colleague please',
  });
  expect(result).toMatchObject({ ok: true, reply: { needsHuman: true } });
  expect(result).not.toHaveProperty('checkoutName');
  expect(mocks.search).not.toHaveBeenCalled();
});

it('never sends a pasted account number to the name interpreter', async () => {
  vi.stubEnv('EKAETTE_CHATWOOT_CHECKOUT_ENABLED', 'true');
  await generateChatAutoReply({
    ...input,
    history: checkout('Name?'),
    question: 'My number is 08012345678',
  });
  expect(mocks.generate).not.toHaveBeenCalled();
  expect(mocks.search).not.toHaveBeenCalled();
});

it.each([
  false,
  true,
])('excludes a pasted address before lookup or generation, name prompt %s', async (namePrompt) => {
  vi.stubEnv('EKAETTE_CHATWOOT_CHECKOUT_ENABLED', 'true');
  const result = await generateChatAutoReply({
    ...input,
    history: namePrompt ? checkout('Name?') : [],
    question: '12 Admiralty Way, Lagos',
  });
  expect(result).toEqual({ ok: false, reason: 'unavailable' });
  expect(mocks.search).not.toHaveBeenCalled();
  expect(mocks.generate).not.toHaveBeenCalled();
});
it('does not replay an address when shopping resumes', async () => {
  mocks.generate.mockResolvedValueOnce({ object: reply });
  await generateChatAutoReply({
    ...input,
    history: [
      { role: 'user', content: '12 Admiralty Way, Lagos' },
      { role: 'assistant', content: 'Thanks.' },
    ],
    question: 'Is the Demo Phone X available?',
  });
  expect(mocks.search).toHaveBeenCalled();
  for (const helper of [mocks.search, mocks.generate])
    expect(JSON.stringify(helper.mock.calls)).not.toContain('Admiralty');
});
