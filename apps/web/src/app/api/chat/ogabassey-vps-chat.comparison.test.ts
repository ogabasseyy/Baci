import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { variantId } from '@/lib/chatwoot/product-card-projection.test-support';
import * as phone from './ogabassey-phone-response';
import { tryOgabasseyPreferredResponse } from './ogabassey-preferred-response';
import {
  data,
  expectedOffer,
  headers,
  input,
  samplePhone,
} from './ogabassey-vps-chat.test-support';

vi.mock('@/lib/tenant-rate-limit', () => ({
  checkTenantRateLimit: async () => 'allowed',
}));
const card = vi.hoisted(() => vi.fn());
vi.mock('./ogabassey-vps-card', () => ({ ogabasseyVpsCard: card }));

const upstream = vi.fn();
beforeEach(() => {
  vi.stubEnv('OGABASSEY_VPS_CHAT_ENABLED', 'true');
  vi.stubEnv('NEXT_PUBLIC_OGABASSEY_DIRECT_CHAT', 'true');
  vi.resetAllMocks();
  vi.stubGlobal('fetch', upstream);
  vi.stubEnv('OGABASSEY_VPS_CHAT_TOKEN', 'x'.repeat(64));
  upstream.mockResolvedValue(Response.json(data));
  card.mockResolvedValue({
    verifiedOffer: expectedOffer,
    ...samplePhone,
    selection: { variant_id: variantId },
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});
it.each([
  'The iPhone 11 costs ₦180,000 and the iPhone 12 costs ₦120,000.',
  'I would pick the iPhone 11 over the iPhone 12.',
  'The iPhone 11 and iPhone 12 are available.',
])('leaves multi-product decisions and prices with the shared planner for %s', async (text) => {
  const products = [
    data.products[0],
    {
      id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      slug: 'iphone-12',
      variantId: null,
      price: null,
    },
  ];
  upstream.mockResolvedValueOnce(Response.json({ ...data, products, text }));
  card
    .mockResolvedValueOnce({
      ...samplePhone,
      verifiedOffer: expectedOffer,
      selection: { variant_id: variantId },
    })
    .mockResolvedValueOnce({
      ...samplePhone,
      id: products[1].id,
      name: 'iPhone 12',
      slug: 'iphone-12',
      price: 180000,
      verifiedOffer: 'The iPhone 12 starts at ₦180,000.',
    });
  const planned = new Response('Verified comparison');
  const planner = vi
    .spyOn(phone, 'tryOgabasseyPhoneResponse')
    .mockResolvedValueOnce(planned);
  try {
    const turns = [
      {
        role: 'user' as const,
        content: 'iPhone 11 or iPhone 12, which should I buy?',
      },
    ];
    const response = await tryOgabasseyPreferredResponse(
      new Request('https://ogabassey.com/api/chat', {
        method: 'POST',
        headers,
      }),
      turns,
      {
        ...input,
        agenticCheckoutEnabled: true,
        businessName: 'Ogabassey',
        priceNegotiationEnabled: true,
      },
      'auto',
      () => 25000
    );
    expect(upstream).toHaveBeenCalledTimes(1);
    expect(response).toBe(planned);
    expect(planner.mock.calls[0]?.[1]).toEqual(turns);
    expect(card).not.toHaveBeenCalled();
  } finally {
    planner.mockRestore();
  }
});
