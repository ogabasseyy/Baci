import { vi } from 'vitest';

// ---- Module-scope mutable state for controlling mocks ----
export const santaRouteState = {
  rateLimitAllowed: true,
  rateLimitResetIn: 0,
  mockProducts: 'Product List Here',
};

// ---- Mocks ----

vi.mock('ai', () => ({ generateText: vi.fn() }));

vi.mock('next/headers', () => ({
  headers: vi.fn(async () => ({
    get: (name: string) => {
      if (name === 'x-forwarded-for') return '127.0.0.1';
      if (name === 'x-real-ip') return '127.0.0.1';
      return null;
    },
  })),
}));

// Partial mock of @/ai/provider: santa/route.ts consumes checkRateLimit +
// AI_RATE_LIMITS directly; the real (unmocked) @/ai/text-provider-chain
// consumes the model exports below to build the real provider chain, so
// generateTextWithChain runs for real against the mocked `ai`.generateText.
vi.mock('@/ai/provider', () => ({
  checkRateLimit: vi.fn(() =>
    santaRouteState.rateLimitAllowed
      ? { allowed: true }
      : { allowed: false, resetIn: santaRouteState.rateLimitResetIn }
  ),
  AI_RATE_LIMITS: { santa: { requests: 10, windowMs: 60000 } },
  ACTIVE_TEXT_MODEL_NAME: 'gemini-2.5-flash',
  FALLBACK_TEXT_MODEL_NAME: 'gemini-2.5-flash-lite',
  activeTextModel: 'mock-active-model',
  fallbackTextModel: 'mock-fallback-model',
}));

vi.mock('@/ai/santa-data', () => ({
  getCachedSantaProducts: vi.fn(async () => santaRouteState.mockProducts),
}));
vi.mock('@/lib/agentic/agentic-chat-tenant', () => ({
  resolveAgenticChatTenant: vi.fn(async () => ({
    agenticCheckoutEnabled: true,
    businessName: 'Demo Store',
    currencyCode: 'NGN',
    merchantId: 'merchant-1',
    merchantSlug: 'demo-store',
    priceNegotiationEnabled: true,
  })),
}));
vi.mock('./santa-analytics', () => ({
  logSantaInteraction: vi.fn(async () => undefined),
}));

vi.mock('@/lib/sanitize', () => ({
  sanitizeHtml: vi.fn((input: string) => input),
}));

vi.mock('@/lib/supabase/service', () => ({
  createServiceClient: vi.fn(() => ({
    from: () => ({
      insert: vi.fn().mockResolvedValue({ error: null }),
    }),
  })),
}));

vi.mock('@/ai/prompts/santa', () => ({
  SANTA_ERROR_MESSAGES: {
    general: 'Santa is taking a break. Please try again later!',
  },
}));

import { generateText } from 'ai';

// ---- Helpers ----

type GenerateTextResult = Awaited<ReturnType<typeof generateText>>;

export function respondByModel(map: Record<string, string | Error>) {
  vi.mocked(generateText).mockImplementation(((opts: { model: string }) => {
    const behavior = map[opts.model];
    if (behavior instanceof Error) {
      return Promise.reject(behavior);
    }
    return Promise.resolve({ text: behavior } as GenerateTextResult);
  }) as unknown as typeof generateText);
}

export function makeRequest(body: unknown): Request {
  return new Request('http://localhost:3000/api/chat/santa', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

export function makeInvalidJsonRequest(): Request {
  return new Request('http://localhost:3000/api/chat/santa', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: 'not valid json{{{',
  });
}

export const wishOpeningTime = new Date('2026-12-24T23:00:00.000Z');
