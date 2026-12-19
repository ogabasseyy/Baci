import { expect, it, vi } from 'vitest';
import { generateText, POST, routeState } from './route.test-support';
import { makeRequest } from './route-requests.test-support';

it.each([
  'My card was charged twice',
  'What is my wallet balance?',
  'Hello',
  'My name is Ada',
  'Where is my order?',
])('offers an actionable handover after abstention without sending a transcript on %s', async (content) => {
  routeState.chatProvider = 'gemini';
  if (!routeState.mockTenant) throw new Error('Missing tenant fixture');
  routeState.mockTenant.merchantId = 'fceb64ff-2b81-4967-bdb3-f1211c466733';
  const { generateKeyPairSync } = await import('node:crypto');
  const { privateKey } = generateKeyPairSync('ed25519');
  vi.stubEnv(
    'EKAETTE_PRIVATE_SIGNING_KEY',
    privateKey.export({ format: 'der', type: 'pkcs8' }).toString('base64')
  );
  vi.stubGlobal(
    'fetch',
    vi.fn().mockResolvedValue(new Response(null, { status: 204 }))
  );
  try {
    const response = await POST(
      makeRequest({
        messages: [{ role: 'user', content }],
      })
    );
    expect(response.headers.get('x-baci-chat-fallback')).toBeNull();
    const answer = await response.text();
    const workflow = content === 'Where is my order?';
    const receipt = response.headers.get('x-baci-shopping-state');
    const followUp = (body: unknown) => {
      const follow = makeRequest(body);
      if (receipt) follow.headers.set('x-baci-shopping-state', receipt);
      return follow;
    };
    if (workflow) {
      expect(receipt).toMatch(/^ek1/);
      await POST(
        followUp({
          messages: [
            { role: 'assistant', content: 'Please enter your order number.' },
            { role: 'user', content: 'OGB-48291' },
          ],
        })
      );
      // Only the untyped opening can be classified. The active order
      // prompt and reply must never cross the workflow boundary.
      expect(fetch).toHaveBeenCalledOnce();
      expect(
        JSON.parse(String(vi.mocked(fetch).mock.calls[0]?.[1]?.body))
      ).toEqual({
        task: 'frame',
        merchantId: routeState.mockTenant.merchantId,
        text: content,
      });
    }
    if (workflow) expect(answer).toContain('Orders');
    expect(answer).toContain('bring someone from the store');
    vi.mocked(fetch).mockResolvedValueOnce(
      Response.json({ action: 'handoff', subject: null, priority: null })
    );
    const next = await POST(
      followUp({
        messages: [
          { role: 'user', content },
          { role: 'assistant', content: answer },
          { role: 'user', content: 'I want to speak to a human agent' },
        ],
      })
    );
    expect(next.headers.get('x-baci-chat-fallback')).toBe('handoff');
    vi.mocked(fetch).mockResolvedValueOnce(
      Response.json({ action: 'conversation', subject: null, priority: null })
    );
    const declined = await POST(
      followUp({
        messages: [
          { role: 'user', content },
          { role: 'assistant', content: answer },
          {
            role: 'user',
            content: 'No thanks, I prefer to stay with the assistant.',
          },
        ],
      })
    );
    expect(declined.headers.get('x-baci-chat-fallback')).toBeNull();
    expect(fetch).toHaveBeenCalledTimes(3);
    expect(
      JSON.parse(String(vi.mocked(fetch).mock.calls.at(-1)?.[1]?.body))
    ).toEqual({
      task: 'frame',
      merchantId: routeState.mockTenant.merchantId,
      text: 'No thanks, I prefer to stay with the assistant.',
    });
    if (workflow) {
      vi.mocked(fetch).mockResolvedValueOnce(
        Response.json({ action: 'price', priority: null, subject: null })
      );
      const shopping = await POST(
        followUp({
          messages: [
            { role: 'user', content },
            { role: 'assistant', content: answer },
            { role: 'user', content: 'How much is a gaming laptop?' },
          ],
        })
      );
      expect(shopping.headers.get('x-baci-chat-catalog')).toBe('checked');
    }
    expect(generateText).not.toHaveBeenCalled();
  } finally {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  }
});
