import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { chatHistoryContent } from '@/components/storefront/ogabassey/components/chat/chat-history-content';
import { checkTenantRateLimit } from '@/lib/tenant-rate-limit';
import { tryOgabasseyVpsChat } from './ogabassey-vps-chat';
import {
  headers,
  historyEvent,
  input,
  messages,
} from './ogabassey-vps-chat.test-support';
import { verifyVpsCardContext } from './verify-vps-card-context';

vi.mock('@/lib/tenant-rate-limit', () => ({ checkTenantRateLimit: vi.fn() }));
vi.mock('./verify-vps-card-context', () => ({ verifyVpsCardContext: vi.fn() }));
const check = vi.mocked(checkTenantRateLimit);
const fetcher = vi.fn();
beforeEach(() => {
  vi.stubEnv('NEXT_PUBLIC_OGABASSEY_DIRECT_CHAT', 'true');
  vi.stubEnv('OGABASSEY_VPS_CHAT_ENABLED', 'true');
  vi.stubEnv('OGABASSEY_VPS_CHAT_TOKEN', 'x'.repeat(64));
  vi.stubEnv('VERCEL', '1');
  vi.stubGlobal('fetch', fetcher);
  vi.mocked(verifyVpsCardContext).mockResolvedValue([]);
});
afterEach(() => {
  vi.resetAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});
function ask(
  ip = '192.0.2.9',
  forwarded = '192.0.2.10',
  question = messages[0].content
) {
  const req = new Request('https://ogabassey.com/api/chat', {
    method: 'POST',
    headers: { ...headers, 'x-real-ip': ip, 'x-forwarded-for': forwarded },
  });
  return tryOgabasseyVpsChat(
    req,
    [
      ...messages,
      {
        role: 'assistant',
        content: chatHistoryContent({
          role: 'model',
          text: 'Here it is',
          uiEvents: [historyEvent],
        }),
      },
      { role: 'user', content: question },
    ],
    input,
    24000
  );
}
it.each([
  'denied',
  'unavailable',
] as const)('keeps both verification and provider local when a client limit is %s', async (verdict) => {
  check.mockResolvedValue(verdict);
  expect(await ask()).toBeNull();
  expect(verifyVpsCardContext).not.toHaveBeenCalled();
  expect(fetcher).not.toHaveBeenCalled();
  expect(check.mock.calls.map((call) => call[0])).toEqual([
    'ekaette-web-visitor:minute',
    'ekaette-web-visitor:hour',
  ]);
});
it('does not charge the store or expose addresses for a denied visitor', async () => {
  check.mockResolvedValue('denied');
  await ask();
  await ask('192.0.2.9', '192.0.2.211');
  await ask('192.0.2.18');
  const keys = check.mock.calls
    .filter((c) => c[0] === 'ekaette-web-visitor:minute')
    .map((c) => c[1]);
  expect(keys).toHaveLength(3);
  expect(keys[0]).toBe(keys[1]);
  expect(keys[0]).not.toBe(keys[2]);
  expect(JSON.stringify(keys)).not.toContain('192.0.2.');
});
it.each([
  'denied',
  'unavailable',
] as const)('avoids both catalogue reads and the VPS when the shared store limit is %s', async (verdict) => {
  check.mockImplementation(async (namespace) =>
    namespace === 'ekaette-web-pilot:hour' ? verdict : 'allowed'
  );
  expect(await ask()).toBeNull();
  expect(fetcher).not.toHaveBeenCalled();
  expect(verifyVpsCardContext).not.toHaveBeenCalled();
  expect(check).toHaveBeenCalledWith(
    'ekaette-web-pilot:hour',
    input.merchantId,
    expect.any(Object)
  );
});
it('verifies complete comparisons in order across events in one reply', async () => {
  check.mockResolvedValue('allowed');
  const events = [
    [1, 2],
    [3, 4],
  ].map((pair) => ({
    ...historyEvent,
    products: pair.map((i) => ({
      ...historyEvent.products[0],
      id: `10000000-0000-4000-8000-00000000000${i}`,
    })),
  }));
  const content = chatHistoryContent({
    role: 'model',
    text: 'Here they are',
    uiEvents: events,
  });
  await tryOgabasseyVpsChat(
    new Request('https://ogabassey.com/api/chat', { method: 'POST', headers }),
    [...messages, { role: 'assistant', content }, ...messages],
    input,
    24000
  );
  expect(
    vi
      .mocked(verifyVpsCardContext)
      .mock.calls[0]?.[1].map((group) => group.map((card) => card.id))
  ).toEqual(events.map((event) => event.products.map((product) => product.id)));
});

it.each([
  'Is it still available?',
  'How much is an iPhone 12?',
])('leaves the whole turn with Baci if the preceding iPhone 11 selection is stale: %s', async (question) => {
  check.mockResolvedValue('allowed');
  vi.mocked(verifyVpsCardContext).mockResolvedValue(null);
  expect(await ask(undefined, undefined, question)).toBeNull();
  expect(verifyVpsCardContext).toHaveBeenCalledOnce();
  expect(fetcher).not.toHaveBeenCalled();
});

it.each([
  'plain',
  'checkpoint',
  'budget',
  'targetBudget',
  'requirement',
] as const)('routes focused comparison cards without losing %s state', async (mode) => {
  check.mockResolvedValue('allowed');
  const first = historyEvent.products[0];
  const second = {
    ...first,
    id: '10000000-0000-4000-8000-000000000002',
    name: 'iPhone 12',
    slug: 'iphone-12',
  };
  const content = chatHistoryContent({
    role: 'model',
    text: 'Compare',
    uiEvents: [{ ...historyEvent, products: [first, second] }],
    directChoice: {
      id: first.id,
      slug: 'iphone-11',
      name: first.name,
      variantId: first.selection.variant_id,
    },
  });
  const budget = { amount: 300000, currency: 'NGN', exclusive: false };
  const state =
    mode === 'checkpoint'
      ? 'ek1.22222222-2222-4222-8222-222222222222'
      : encodeURIComponent(
          JSON.stringify({
            version: 1,
            targets: [
              {
                model: 'iphone 11',
                storage: [],
                colors: [],
                conditions: [],
                budget: mode === 'targetBudget' ? budget : undefined,
                unverifiedRequirements:
                  mode === 'requirement' ? true : undefined,
              },
            ],
            budget: mode === 'budget' ? budget : null,
            productIds: [first.id],
          })
        );
  await tryOgabasseyVpsChat(
    new Request('https://ogabassey.com/api/chat', {
      method: 'POST',
      headers: {
        ...headers,
        'x-baci-shopping-state': state,
      },
    }),
    [
      ...messages,
      { role: 'assistant', content },
      { role: 'user', content: 'What about the other one?' },
    ],
    input,
    24000
  );
  if (mode !== 'plain') {
    expect(verifyVpsCardContext).not.toHaveBeenCalled();
    expect(fetcher).not.toHaveBeenCalled();
    return;
  }
  expect(
    vi
      .mocked(verifyVpsCardContext)
      .mock.calls[0]?.[1].map((group) => group.map((card) => card.id))
  ).toEqual([[first.id, second.id], [first.id]]);
});
