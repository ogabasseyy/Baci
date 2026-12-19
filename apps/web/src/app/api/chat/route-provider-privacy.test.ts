import { expect, it, vi } from 'vitest';
import {
  createLlmChatResponse,
  createOllamaAgenticChatResponse,
  generateText,
  POST,
  routeState,
  TEST_LLM_SERVER_BEARER,
  TEST_LLM_SERVER_URL,
} from './route.test-support';
import { makeRequest } from './route-requests.test-support';

it.each([
  'I want to speak to a human agent',
  'I want to speak to a human agent about a charge under ₦50,000.',
  'iPhone 13. I was debited less than ₦50,000.',
])('retains the human route during a private worker outage for %s', async (content) => {
  routeState.chatProvider = 'gemini';
  if (!routeState.mockTenant) throw new Error('Missing tenant fixture');
  routeState.mockTenant.merchantId = 'fceb64ff-2b81-4967-bdb3-f1211c466733';
  const { generateKeyPairSync } = await import('node:crypto');
  const { privateKey } = generateKeyPairSync('ed25519');
  vi.stubEnv(
    'EKAETTE_PRIVATE_SIGNING_KEY',
    privateKey.export({ format: 'der', type: 'pkcs8' }).toString('base64')
  );
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('offline')));
  try {
    const response = await POST(
      makeRequest({
        messages: [{ role: 'user', content }],
      })
    );
    expect(response.headers.get('x-baci-chat-fallback')).toBe('handoff');
    const fallback = await response.text();
    expect(fallback).not.toMatch(/connect you|connecting/i);
    expect(fallback).toMatch(/contact page/i);
    expect(generateText).not.toHaveBeenCalled();
  } finally {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  }
});
it.each([
  'My card was charged twice',
  'My card was charged twice for an iPhone 13',
  'What is my wallet balance?',
  'What are your opening hours?',
  'Where is my order?',
])('keeps store service requests answerable during recovery: %s', async (content) => {
  routeState.chatProvider = 'gemini';
  const response = await POST(
    makeRequest({ messages: [{ role: 'user', content }] })
  );
  expect(response.status).toBe(200);
  expect(await response.text()).toMatch(/store|order|support|contact/i);
  expect(generateText).not.toHaveBeenCalled();
});
it('keeps the current shopper message and history out of generic shopping recovery on interpreter outage', async () => {
  vi.stubEnv('EKAETTE_PRIVATE_SIGNING_KEY', 'invalid-signing-key');
  try {
    routeState.chatProvider = 'gemini';
    const response = await POST(
      makeRequest({
        messages: [
          { role: 'user', content: 'Previous identity 4922' },
          { role: 'assistant', content: 'Which product interests you?' },
          {
            role: 'user',
            content: "Which phone should I buy, my kik's midnight.",
          },
        ],
      })
    );
    expect(response.status).toBe(200);
    expect(JSON.stringify(vi.mocked(generateText).mock.calls)).not.toMatch(
      /midnight|4922/
    );
  } finally {
    vi.unstubAllEnvs();
  }
});
it.each([
  '',
  'invalid',
])('never discloses earlier shopping turns to generic recovery, key=%s', async (key) => {
  vi.stubEnv('EKAETTE_PRIVATE_SIGNING_KEY', key);
  try {
    routeState.chatProvider = 'gemini';
    const response = await POST(
      makeRequest({
        messages: [
          {
            role: 'user',
            content: 'Which phone should I buy? My Kik is midnight.',
          },
          { role: 'assistant', content: 'Do you have a shortlist?' },
          { role: 'user', content: 'Which would you recommend?' },
        ],
      })
    );
    expect(response.status).toBe(200);
    expect(JSON.stringify(vi.mocked(generateText).mock.calls)).not.toContain(
      'midnight'
    );
  } finally {
    vi.unstubAllEnvs();
  }
});
it.each([
  'llm',
  'ollama',
] as const)('retains only the active checkout on %s, including field corrections', async (mode) => {
  routeState.chatProvider = mode;
  routeState.llmServerUrl = TEST_LLM_SERVER_URL;
  routeState.llmServerBearer = TEST_LLM_SERVER_BEARER;
  routeState.ollamaBaseUrl = 'https://ollama.example.com';
  vi.stubGlobal('fetch', vi.fn());
  try {
    const response = await POST(
      makeRequest({
        messages: [
          { role: 'user', content: 'My email is gone@example.invalid' },
          { role: 'assistant', content: 'That request is complete.' },
          { role: 'user', content: 'I want to checkout the canvas bag.' },
          { role: 'assistant', content: 'Please give your full name.' },
          { role: 'user', content: 'Test Buyer' },
          {
            role: 'assistant',
            content: 'Please confirm your delivery address?',
          },
          { role: 'user', content: '17 Example Lane' },
          { role: 'user', content: 'Correction, 19 Example Lane' },
        ],
      })
    );
    expect(response.status).toBe(200);
    const sent = JSON.stringify(
      mode === 'llm'
        ? vi.mocked(createLlmChatResponse).mock.calls[0]?.[0].messages
        : vi.mocked(createOllamaAgenticChatResponse).mock.calls[0]?.[0].messages
    );
    expect(sent).toContain('confirm your delivery address');
    expect(sent).toContain('canvas bag');
    expect(sent).toContain('Test Buyer');
    expect(sent).toContain('17 Example Lane');
    expect(sent).toContain('19 Example Lane');
    expect(sent).not.toContain('gone@example.invalid');
    expect(generateText).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  } finally {
    vi.unstubAllGlobals();
  }
});
