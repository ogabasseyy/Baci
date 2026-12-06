import { afterEach, expect, it, vi } from 'vitest';
import { resetProviderCooldowns } from '@/ai/provider-cooldown';
import { POST } from './route';

vi.mock('next/headers', () => ({ headers: async () => new Headers() }));
vi.mock('@/lib/agentic/agentic-chat-tenant', () => ({
  resolveAgenticChatTenant: async () => ({
    merchantId: 'merchant-1',
    merchantSlug: 'ogabassey',
    businessName: 'Ogabassey',
    currencyCode: 'NGN',
    agenticCheckoutEnabled: true,
    priceNegotiationEnabled: true,
  }),
}));
vi.mock('./fast-catalog-flow', () => ({
  tryFastCatalogChat: async () => null,
}));

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  resetProviderCooldowns();
});

it('returns an answer to the iOS storefront request after OpenAI rejects the primary key', async () => {
  vi.stubEnv('AI_CHAT_PROVIDER', 'auto');
  vi.stubEnv('OPENAI_API_KEY', 'test-primary');
  vi.stubEnv('OPENAI_API_KEY_BACKUP', 'test-backup');
  vi.stubEnv('META_MODEL_API_KEY', '');
  vi.stubEnv('DEEPSEEK_API_KEY', '');
  const answer = 'Hello there! What can I help you with today?';
  const authorizationHeaders: Array<string | null> = [];
  const fetchMock = vi.fn<typeof fetch>(async (url, init) => {
    expect(url).toBe('https://api.openai.com/v1/responses');
    const authorization = new Headers(init?.headers).get('authorization');
    authorizationHeaders.push(authorization);
    if (authorization === 'Bearer test-primary') {
      return Response.json(
        {
          error: { message: 'Test quota exceeded', type: 'insufficient_quota' },
        },
        { status: 429 }
      );
    }
    return Response.json({
      id: 'resp_ios_test',
      created_at: 0,
      model: 'gpt-6-luna',
      status: 'completed',
      output: [
        {
          id: 'msg_ios_test',
          type: 'message',
          role: 'assistant',
          content: [{ type: 'output_text', text: answer, annotations: [] }],
        },
      ],
      usage: { input_tokens: 12, output_tokens: 11 },
    });
  });
  vi.stubGlobal('fetch', fetchMock);

  const response = await POST(
    new Request('https://usebaci.com/api/chat', {
      method: 'POST',
      headers: {
        Accept: 'text/plain',
        'Content-Type': 'application/json',
        'Cache-Control': 'no-cache',
      },
      body: JSON.stringify({
        messages: [{ role: 'user', content: 'Hi Ekaette!' }],
      }),
    })
  );

  expect(response.status).toBe(200);
  expect(await response.text()).toBe(answer);
  expect(authorizationHeaders).toEqual([
    'Bearer test-primary',
    'Bearer test-backup',
  ]);
});
