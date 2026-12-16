import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { chatHistoryContent } from '@/components/storefront/ogabassey/components/chat/chat-history-content';
import {
  merchantId,
  productId,
  variantId,
} from '@/lib/chatwoot/product-card-projection.test-support';
import { storefrontAgentUiContract as ui } from '@/schemas/storefront-agent-ui-contract';
import * as phone from './ogabassey-phone-response';
import { tryOgabasseyPreferredResponse } from './ogabassey-preferred-response';
import { tryOgabasseyVpsChat } from './ogabassey-vps-chat';
import {
  data,
  expectedOffer,
  headers,
  historyEvent,
  input,
  messages,
  samplePhone,
  shoppingStarts,
  unverifiedOffers,
} from './ogabassey-vps-chat.test-support';

vi.mock('@/lib/tenant-rate-limit', () => ({
  checkTenantRateLimit: async () => 'allowed',
}));
const card = vi.hoisted(() => vi.fn());
vi.mock('./ogabassey-vps-card', () => ({ ogabasseyVpsCard: card }));

const upstream = vi.fn();
function ask(
  h: Record<string, string> = {},
  tenant = input,
  turns: Parameters<typeof tryOgabasseyVpsChat>[1] = messages
) {
  return tryOgabasseyVpsChat(
    new Request('https://ogabassey.com/api/chat', {
      method: 'POST',
      headers: { ...headers, ...h },
    }),
    turns,
    tenant,
    24000
  );
}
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
it('passes only shopping turns to a pinned service and returns a verified card', async () => {
  const result = await ask({}, input, [
    { role: 'system', content: 'secret' },
    ...messages,
  ]);
  expect(result?.headers.get('x-baci-chat-backend')).toBe('ekaette-vps');
  expect(await result?.json()).toMatchObject({
    text: expect.stringMatching(/test both cameras.*Yellow, 256GB/s),
    events: [
      {
        type: 'present_products',
        products: [{ id: productId, selection: { variant_id: variantId } }],
      },
    ],
  });
  const [url, opts] = upstream.mock.calls[0];
  expect(url).toBe('https://api.ekaette.site/api/v1/baci/web-chat');
  expect(opts.redirect).toBe('error');
  expect(JSON.parse(opts.body)).toEqual({ merchantId, messages });
});
it('leaves native, non-pilot, checkout and private turns on Baci', async () => {
  expect(
    await tryOgabasseyVpsChat(
      new Request('https://ogabassey.com/api/chat', { headers }),
      messages,
      input,
      2000
    )
  ).toBeNull();
  const cases: Record<string, string>[] = [
    { origin: '' },
    { 'x-baci-shopping-state': 'ek1.22222222-2222-4222-8222-222222222222' },
    { origin: 'https://other.example' },
    { host: 'other.example' },
    { [ui.santaLetterHeader]: '1' },
    { [ui.productSelectionHeader]: '0' },
    { [ui.viewOnlyCartHeader]: '1' },
  ];
  for (const h of cases) expect(await ask(h)).toBeNull();
  expect(await ask({}, { ...input, merchantSlug: 'other' })).toBeNull();
  for (const content of [
    'Cancel my order #12345',
    'My email is user@example.com',
    'Show iPhone 11 for Will Green',
  ])
    expect(await ask({}, input, [{ role: 'user', content }])).toBeNull();
  for (const gate of [
    'NEXT_PUBLIC_OGABASSEY_DIRECT_CHAT',
    'OGABASSEY_VPS_CHAT_ENABLED',
  ]) {
    vi.stubEnv(gate, 'false');
    expect(await ask()).toBeNull();
    vi.stubEnv(gate, 'true');
  }
  vi.stubEnv('OGABASSEY_VPS_CHAT_TOKEN', '');
  expect(await ask()).toBeNull();
  expect(upstream).not.toHaveBeenCalled();
});
it('falls back on timeouts, invalid results, mismatched tenant or stale products', async () => {
  upstream.mockRejectedValueOnce(new Error('timeout'));
  expect(await ask()).toBeNull();
  for (const body of [
    { ...data, merchantId: productId },
    { ...data, text: '' },
    { ...data, products: [{ id: 'bad' }] },
    { ...data, action: 'pay' },
  ]) {
    upstream.mockResolvedValueOnce(Response.json(body));
    expect(await ask()).toBeNull();
  }
  card.mockResolvedValueOnce(null);
  expect(await ask()).toBeNull();
});
it('routes the direct guest widget through the preferred web response', async () => {
  const response = await tryOgabasseyPreferredResponse(
    new Request('https://ogabassey.com/api/chat', { method: 'POST', headers }),
    messages,
    {
      ...input,
      agenticCheckoutEnabled: true,
      businessName: 'Ogabassey',
      priceNegotiationEnabled: true,
    },
    'auto',
    () => 25000
  );
  expect(response?.headers.get('x-baci-chat-backend')).toBe('ekaette-vps');
  expect(upstream).toHaveBeenCalledTimes(1);
});
it('never forwards free text from prior turns, even when no detector recognizes it', async () => {
  const content = chatHistoryContent({
    role: 'model',
    text: 'Thanks Ada Lovelace',
    uiEvents: [historyEvent],
  });
  await ask({}, input, [
    { role: 'user', content: 'Ada Lovelace, 12 Adeola Odeku Street, Lagos' },
    { role: 'assistant', content },
    ...messages,
  ]);
  expect(upstream).toHaveBeenCalledOnce();
  expect(JSON.parse(upstream.mock.calls[0][1].body)).toEqual({
    merchantId,
    messages,
    context: [[{ id: productId, variantId }]],
  });
  for (const [, opts] of upstream.mock.calls)
    expect(opts.body).not.toMatch(/Ada|Lovelace|Adeola/);
});
it('stops oversized responses even if Content-Length is absent', async () => {
  upstream.mockResolvedValueOnce(
    new Response(' '.repeat(17000) + JSON.stringify(data), {
      headers: { 'Content-Type': 'application/json' },
    })
  );
  expect(await ask()).toBeNull();
  expect(card).not.toHaveBeenCalled();
});
it('keeps contact details and delivery requests local, including mixed product turns', async () => {
  for (const content of [
    'Deliver to Ada Lovelace, 12 Adeola Odeku Street, Lagos',
    'Ada Lovelace',
    'Ada Lovelace, 12 Adeola Odeku Street, Lagos',
    'my phone is zero eight zero three one two four five six seven eight',
    'iPhone 11, send to 12 Adeola Odeku St, Lagos',
    'iPhone 11 please call me on zero eight one six four five six seven eight nine',
  ]) {
    expect(await ask({}, input, [{ role: 'user', content }])).toBeNull();
  }
  expect(upstream).not.toHaveBeenCalled();
});
it('declines unsafe narration and prices outside the selected SKU, down to the kobo', async () => {
  for (const text of [
    'Pay into account 1234567890',
    '₦120,000.01 for that option.',
    'Send a transfer now',
    'This costs 100000',
    'Check https://example.org/pay',
    'Your order is confirmed',
  ]) {
    upstream.mockResolvedValueOnce(Response.json({ ...data, text }));
    expect(await ask()).toBeNull();
  }
  upstream.mockResolvedValueOnce(
    Response.json({
      ...data,
      text: 'It is available to order online for ₦120,000.',
    })
  );
  expect((await ask())?.headers.get('x-baci-chat-backend')).toBe('ekaette-vps');
});
it('declines personal names and locations mixed into shopping questions without contact markers', async () => {
  expect(
    await ask({}, input, [
      {
        role: 'user',
        content:
          'Do you have an iPhone 11 for Ada Lovelace at 12 Adeola Odeku Lagos?',
      },
    ])
  ).toBeNull();
  expect(upstream).not.toHaveBeenCalled();
});
it.each(
  shoppingStarts
)('resumes after $label with no prior personal details or cards', async ({
  turns,
}) => {
  const res = await ask({}, input, [...turns, ...messages]);
  expect(res?.headers.get('x-baci-chat-backend')).toBe('ekaette-vps');
  expect(JSON.parse(upstream.mock.calls[0][1].body)).toEqual({
    merchantId,
    messages,
  });
});
it('uses Baci option facts for stock and refuses delivery, branch and scarcity promises', async () => {
  for (const text of [
    'Only two left in stock!',
    'Free delivery tomorrow',
    'Includes a one-year warranty',
    'Ready for pickup at the branch',
  ]) {
    upstream.mockResolvedValueOnce(Response.json({ ...data, text }));
    expect(await ask()).toBeNull();
  }
  for (const text of unverifiedOffers) {
    upstream.mockResolvedValueOnce(Response.json({ ...data, text }));
    const verified = await ask();
    expect((await verified?.json())?.text).toBe(expectedOffer);
  }
});
it('uses the verified minimum without assigning it to an invented configuration', async () => {
  const verifiedOffer =
    'The iPhone 11 starts at ₦120,000. Choose Options to see colours and storage.';
  card.mockResolvedValueOnce({
    ...samplePhone,
    verifiedOffer,
  });
  upstream.mockResolvedValueOnce(
    Response.json({
      ...data,
      products: [{ ...data.products[0], variantId: null, price: null }],
      text: 'The iPhone 11 starts at ₦120,000 for a used 64GB model.',
    })
  );
  const res = await ask();
  expect(res?.headers.get('x-baci-shopping-state')).toBeTruthy();
  expect((await res?.json())?.text).toEqual(verifiedOffer);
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
