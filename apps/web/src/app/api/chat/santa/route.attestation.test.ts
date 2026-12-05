import { afterEach, expect, it, vi } from 'vitest';

vi.mock('next/headers', () => ({ headers: async () => new Headers() }));
vi.mock('@/ai/provider', () => ({
  checkRateLimit: () => ({ allowed: true }),
  AI_RATE_LIMITS: { santa: { requests: 10, windowMs: 60_000 } },
}));
vi.mock('@/ai/generate-text-with-chain', () => ({
  generateTextWithChain: async () => ({ text: 'Ho ho ho!' }),
}));
vi.mock('@/ai/santa-system-instruction', () => ({
  generateSantaPrompt: async () => 'Santa prompt',
  SANTA_CATALOG_TIMEOUT_MS: 1_000,
}));
vi.mock('@/lib/agentic/agentic-chat-tenant', () => ({
  resolveAgenticChatTenant: async () => ({
    merchantId: 'merchant-1',
    merchantSlug: 'demo-store',
  }),
}));
vi.mock('@/lib/sanitize', () => ({ sanitizeHtml: (value: string) => value }));
vi.mock('./santa-analytics', () => ({
  logSantaInteraction: async () => undefined,
}));

import { POST } from './route';

afterEach(() => vi.useRealTimers());

it('attests the resolved storefront on a successful Santa reply', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-25T00:00:00+01:00'));
  const response = await POST(
    new Request('http://localhost/api/chat/santa', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        messages: [{ role: 'user', content: 'I want a phone!' }],
      }),
    })
  );
  expect(response.status).toBe(200);
  expect(response.headers.get('x-baci-santa-merchant-slug')).toBe('demo-store');
  expect(await response.text()).toBe('Ho ho ho!');
});
