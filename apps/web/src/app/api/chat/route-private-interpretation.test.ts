import { expect, it, vi } from 'vitest';
import { generateText, POST, routeState } from './route.test-support';
import { makeRequest } from './route-requests.test-support';

it.each([
  'How much is the Tecno Camon 30? My Kik is midnight.',
  'What would work for editing prints? My handle is midnight.',
])('keeps unfamiliar products out of raw recovery: %s', async (content) => {
  routeState.chatProvider = 'gemini';
  const response = await POST(
    makeRequest({
      messages: [
        { role: 'user', content: 'Old private phrase' },
        { role: 'assistant', content: 'Which one?' },
        { role: 'user', content },
      ],
    })
  );
  expect(response.status).toBe(200);
  expect(JSON.stringify(vi.mocked(generateText).mock.calls)).not.toMatch(
    /Old private phrase|midnight/
  );
});
it.each([
  'Hello',
  'I am still deciding',
])('keeps an unclassified opening local without transferring it: %s', async (content) => {
  routeState.chatProvider = 'gemini';
  if (!routeState.mockTenant) throw new Error('missing fixture');
  routeState.mockTenant.merchantId = crypto.randomUUID();
  vi.stubEnv('EKAETTE_PRIVATE_SIGNING_KEY', '');
  try {
    const response = await POST(
      makeRequest({ messages: [{ role: 'user', content }] })
    );
    expect(response.headers.has('x-baci-chat-fallback')).toBe(false);
    const text = await response.text();
    expect(text).not.toMatch(/charge|balance|payment/i);
    expect(text).toMatch(/support|contact/i);
    expect(generateText).not.toHaveBeenCalled();
  } finally {
    vi.unstubAllEnvs();
  }
});
it.each([
  'Compare MacBook Air M2 and MacBook Air M3',
  'Compare the linen dress with the cotton shirt',
  'Compare the iPhone 13 with the Sony camera',
])('keeps an unbound comparison local for %s', async (content) => {
  routeState.chatProvider = 'gemini';
  if (!routeState.mockTenant) throw new Error('Missing tenant fixture');
  routeState.mockTenant.merchantId = crypto.randomUUID();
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
        Response.json({ action: 'compare', subject: null, priority: null })
      )
  );
  try {
    const response = await POST(
      makeRequest({ messages: [{ role: 'user', content }] })
    );
    expect(generateText).not.toHaveBeenCalled();
    expect(await response.text()).toMatch(/two.*(listing|link|product)/i);
  } finally {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  }
});
it('interprets a mixed contact turn privately and passes only the decision to recovery', async () => {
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
        action: 'recommend',
        subject: null,
        priority: 'camera',
      })
    )
  );
  try {
    const response = await POST(
      makeRequest({
        messages: [
          {
            role: 'user',
            content:
              'Which phone should I buy for filming? My email is qa5031@example.org.',
          },
        ],
      })
    );
    expect(response.status).toBe(200);
    expect(fetch).toHaveBeenCalledOnce();
    expect(JSON.stringify(vi.mocked(fetch).mock.calls)).toContain(
      'qa5031@example.org'
    );
    const publicCalls = JSON.stringify(vi.mocked(generateText).mock.calls);
    expect(publicCalls).toContain('camera');
    expect(publicCalls).not.toMatch(/qa5031|example.org|buy for filming/i);
  } finally {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  }
});
