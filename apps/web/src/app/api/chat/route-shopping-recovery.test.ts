import { expect, it, vi } from 'vitest';
import { generateText, POST, routeState } from './route.test-support';
import { makeRequest } from './route-requests.test-support';

it('resumes a general recommendation under a corrected limit without sending the raw turn to a provider', async () => {
  routeState.chatProvider = 'gemini';
  if (!routeState.mockTenant) throw Error('Missing tenant');
  routeState.mockTenant.merchantId = crypto.randomUUID();
  const { generateKeyPairSync } = await import('node:crypto');
  const { privateKey } = generateKeyPairSync('ed25519');
  vi.stubEnv(
    'EKAETTE_PRIVATE_SIGNING_KEY',
    privateKey.export({ format: 'der', type: 'pkcs8' }).toString('base64')
  );
  const worker = vi.fn().mockResolvedValue(
    Response.json({
      action: 'recommend',
      subject: null,
      priority: 'performance',
    })
  );
  vi.stubGlobal('fetch', worker);
  try {
    const original = {
      role: 'user',
      content: 'Which laptop should I buy under USD 500?',
    };
    const first = await POST(makeRequest({ messages: [original] }));
    const prompt = await first.text();
    const token = first.headers.get('x-baci-shopping-state');
    expect(token).toMatch(/^ek1/);
    const request = makeRequest({
      messages: [
        original,
        { role: 'assistant', content: prompt },
        { role: 'user', content: '₦400,000' },
      ],
    });
    request.headers.set('x-baci-shopping-state', String(token));
    await POST(request);
    expect(worker).toHaveBeenCalledOnce();
    const sent = JSON.stringify(vi.mocked(generateText).mock.calls);
    expect(sent).toContain('recommend');
    expect(sent).toContain('performance');
    expect(sent).not.toContain(original.content);
    expect(sent).not.toContain('₦400,000');
  } finally {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  }
});
it('keeps a private conversation decision in chat when a visitor declines an agent', async () => {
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
    vi.fn().mockResolvedValue(
      Response.json({
        action: 'conversation',
        subject: null,
        priority: null,
      })
    )
  );
  try {
    const response = await POST(
      makeRequest({
        messages: [
          { role: 'user', content: 'I prefer to stay with the assistant.' },
        ],
      })
    );
    expect(response.headers.get('x-baci-chat-fallback')).toBeNull();
    expect(generateText).not.toHaveBeenCalled();
  } finally {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  }
});
it.each([
  'I want to speak to a human agent',
  'I want to speak to a human agent about my refund.',
  'Please connect me to a human agent, my payment failed.',
])('routes an untyped human request straight to staff for %s', async (content) => {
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
    vi
      .fn()
      .mockResolvedValue(
        Response.json({ action: 'handoff', subject: null, priority: null })
      )
  );
  try {
    const response = await POST(
      makeRequest({
        messages: [{ role: 'user', content }],
      })
    );
    expect(response.headers.get('x-baci-chat-fallback')).toBe('handoff');
    expect(generateText).not.toHaveBeenCalled();
  } finally {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  }
});
