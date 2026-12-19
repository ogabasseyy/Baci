import { expect, it, vi } from 'vitest';
import {
  createLlmChatResponse,
  generateText,
  POST,
  routeState,
  TEST_LLM_SERVER_BEARER,
  TEST_LLM_SERVER_URL,
} from './route.test-support';
import { makeRequest } from './route-requests.test-support';

it.each([
  ['Does the iPhone 13 support NFC?', 'nfc', undefined],
  ['Does the iPhone 13 support NFC under USD 500?', 'nfc', '₦400,000'],
  [
    'Does the iPhone 13 charge on a wireless pad?',
    'wireless_charging',
    undefined,
  ],
  [
    'Does the iPhone 13 support this particular connection?',
    undefined,
    undefined,
  ],
] as const)('keeps a validated feature or asks rather than guessing: %s', async (content, topic, correction) => {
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
    vi.fn().mockResolvedValue(
      Response.json({
        action: 'technical',
        priority: null,
        subject: null,
        topic,
      })
    )
  );
  try {
    const original = { role: 'user', content };
    let result = await POST(makeRequest({ messages: [original] }));
    if (correction) {
      const receipt = result.headers.get('x-baci-shopping-state');
      expect(receipt).toMatch(/^ek1/);
      const continuation = makeRequest({
        messages: [
          original,
          { role: 'assistant', content: await result.text() },
          { role: 'user', content: correction },
        ],
      });
      continuation.headers.set('x-baci-shopping-state', String(receipt));
      result = await POST(continuation);
      expect(JSON.stringify(vi.mocked(generateText).mock.calls)).not.toContain(
        correction
      );
    }
    expect(result.status).toBe(200);
    if (!topic) {
      expect(generateText).not.toHaveBeenCalled();
      expect(await result.text()).toContain('Which feature');
    } else {
      const sent = JSON.stringify(vi.mocked(generateText).mock.calls);
      expect(sent).toContain(topic);
      expect(sent).not.toContain(content);
    }
  } finally {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  }
});
it('keeps just the preceding card reference through consecutive checkout fields', async () => {
  routeState.chatProvider = 'llm';
  routeState.llmServerUrl = TEST_LLM_SERVER_URL;
  routeState.llmServerBearer = TEST_LLM_SERVER_BEARER;
  const { appendStorefrontChatCardContext } = await import(
    '@baci/shared/storefront'
  );
  const selected = {
    id: crypto.randomUUID(),
    name: 'Travel bag',
    variantId: crypto.randomUUID(),
    focused: true,
  };
  const old = crypto.randomUUID();
  const messages = [
    { role: 'assistant', content: 'Please enter your order number.' },
    { role: 'user', content: 'OLD-4421' },
    {
      role: 'assistant',
      content: appendStorefrontChatCardContext('Done', [
        [{ id: old, name: 'Old purchase' }],
      ]),
    },
    { role: 'user', content: 'Show me bags' },
    {
      role: 'assistant',
      content: appendStorefrontChatCardContext('Personal aside', [[selected]]),
    },
    { role: 'user', content: 'Add it to my cart' },
    { role: 'assistant', content: 'Please enter your full name.' },
    { role: 'user', content: 'QA Tester' },
    { role: 'assistant', content: 'Please enter your delivery address.' },
    { role: 'user', content: 'QA Street' },
  ];
  await POST(makeRequest({ messages }));
  const sent = JSON.stringify(
    vi.mocked(createLlmChatResponse).mock.calls[0]?.[0].messages
  );
  expect(sent).toContain('Add it to my cart');
  expect(sent).toContain(selected.id);
  expect(sent).toContain(selected.variantId);
  expect(sent).not.toContain(old);
  expect(sent).not.toMatch(/Personal aside|OLD-4421/);
  expect(generateText).not.toHaveBeenCalled();
});
it('retains a pending order prompt through the next contact request on the authorized primary', async () => {
  routeState.chatProvider = 'llm';
  routeState.llmServerUrl = TEST_LLM_SERVER_URL;
  routeState.llmServerBearer = TEST_LLM_SERVER_BEARER;
  const messages = [
    { role: 'user', content: 'Cancel my order' },
    { role: 'assistant', content: 'Please enter your order number.' },
    { role: 'user', content: 'OGB-48291' },
  ];
  await POST(makeRequest({ messages }));
  await POST(
    makeRequest({
      messages: [
        ...messages,
        { role: 'assistant', content: 'Please confirm your email address.' },
        { role: 'user', content: 'buyer@example.invalid' },
      ],
    })
  );
  const calls = vi.mocked(createLlmChatResponse).mock.calls;
  expect(calls).toHaveLength(2);
  for (const [request] of calls) {
    const prompt = JSON.stringify(request.messages);
    expect(prompt).toContain('Cancel my order');
    expect(prompt).toContain('Please enter your order number.');
    expect(prompt).toContain('OGB-48291');
  }
  expect(generateText).not.toHaveBeenCalled();
});
it('ends private disclosure on every later primary conversation turn', async () => {
  routeState.llmServerUrl = TEST_LLM_SERVER_URL;
  routeState.llmServerBearer = TEST_LLM_SERVER_BEARER;
  const result = await POST(
    makeRequest({
      messages: [
        {
          role: 'user',
          content:
            'Which phone for filming? My email is qa5031@example.invalid.',
        },
        {
          role: 'assistant',
          content: 'Let me check qa5031@example.invalid.',
        },
        { role: 'user', content: 'Hello' },
      ],
    })
  );
  expect(result.ok).toBe(true);
  const sent = JSON.stringify(
    vi.mocked(createLlmChatResponse).mock.calls[0]?.[0].messages
  );
  expect(sent).toContain('Hello');
  expect(sent).not.toContain('qa5031');
});
it('preserves the actual workload on the authorized primary during an interpreter outage', async () => {
  vi.stubEnv('EKAETTE_PRIVATE_SIGNING_KEY', 'invalid');
  try {
    routeState.llmServerUrl = TEST_LLM_SERVER_URL;
    routeState.llmServerBearer = TEST_LLM_SERVER_BEARER;
    await POST(
      makeRequest({
        messages: [{ role: 'user', content: 'I need a laptop for AutoCAD' }],
      })
    );
    expect(
      JSON.stringify(
        vi.mocked(createLlmChatResponse).mock.calls[0]?.[0].messages
      )
    ).toContain('AutoCAD');
  } finally {
    vi.unstubAllEnvs();
  }
});
