import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  merchantId,
  productId,
  variantId,
} from '@/lib/chatwoot/product-card-projection.test-support';
import { storefrontAgentUiContract as ui } from '@/schemas/storefront-agent-ui-contract';
import { tryOgabasseyPreferredResponse } from './ogabassey-preferred-response';
import { tryOgabasseyVpsChat } from './ogabassey-vps-chat';

const card = vi.hoisted(() => vi.fn());
vi.mock('./ogabassey-vps-card', () => ({ ogabasseyVpsCard: card }));
const headers = {
  host: 'ogabassey.com',
  origin: 'https://ogabassey.com',
  accept: ui.mediaType,
  [ui.productSelectionHeader]: '1',
};
const messages = [
  { role: 'user' as const, content: 'Do you have an iPhone 11?' },
];
const input = { merchantSlug: 'ogabassey', merchantId, currencyCode: 'NGN' };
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
const data = {
  merchantId,
  text: 'Yes, available online.',
  products: [{ id: productId, slug: 'iphone-11', variantId, price: 120000 }],
};
beforeEach(() => {
  vi.resetAllMocks();
  vi.stubGlobal('fetch', upstream);
  vi.stubEnv('OGABASSEY_VPS_CHAT_TOKEN', 'x'.repeat(64));
  upstream.mockResolvedValue(Response.json(data));
  card.mockResolvedValue({
    id: productId,
    name: 'iPhone 11',
    slug: 'iphone-11',
    brand: null,
    category: null,
    description: null,
    imageUrl: null,
    hasVariants: true,
    variantModel: 'sku_matrix',
    manageStock: false,
    stock: null,
    price: 120000,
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
    text: data.text,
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
  const cases: Record<string, string>[] = [
    { origin: '' },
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
  ])
    expect(await ask({}, input, [{ role: 'user', content }])).toBeNull();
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
