import { expect, it, vi } from 'vitest';
import { prepareChatTurn } from './prepare-chat-turn';

const tenant = {
  merchantId: crypto.randomUUID(),
  merchantSlug: 'store-fixture',
  businessName: 'Shop',
  currencyCode: 'NGN',
  agenticCheckoutEnabled: false,
  priceNegotiationEnabled: false,
};
vi.mock('@/app/api/chat/ogabassey-preferred-response', () => ({
  tryOgabasseyPreferredResponse: vi.fn().mockResolvedValue(null),
}));
type PrivateInterpreter =
  typeof import('@/lib/ekaette-shopping/private-interpretation');
vi.mock(
  '@/lib/ekaette-shopping/private-interpretation',
  async (importOriginal) => ({
    ...(await importOriginal<PrivateInterpreter>()),
    privateAdvice: vi
      .fn()
      .mockResolvedValue({ action: 'handoff', priority: null, subject: null }),
  })
);

it('honours a classified transfer on an arbitrary merchant before recovery or generation', async () => {
  const request = new Request('https://shop.test/api/chat');
  const reply = await prepareChatTurn(
    request,
    tenant,
    [{ role: 'user', content: 'Could a colleague take it from here?' }],
    'session',
    'gemini',
    () => 5000
  );
  expect(reply).toBeInstanceOf(Response);
  if (!(reply instanceof Response)) throw Error('Expected a handover response');
  expect(reply.headers.get('x-baci-chat-fallback')).toBe('handoff');
});
