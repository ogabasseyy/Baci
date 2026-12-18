import { afterEach, expect, it, vi } from 'vitest';
import { messages, tenant } from './ogabassey-phone-response.test-support';

vi.mock('./ogabassey-phone-shopping', () => ({
  answerPhoneShopping: async () => ({
    text: 'Here is the phone.',
    catalogChecked: true,
    events: [
      {
        type: 'present_products',
        intent: 'discover',
        title: 'Phones',
        products: [
          {
            id: '22222222-2222-4222-8222-222222222222',
            name: 'iPhone 11',
            slug: 'iphone-11',
            category: 'Phones',
            hasVariants: false,
            stock: 2,
            price: 320000,
          },
        ],
      },
    ],
  }),
}));

import { tryOgabasseyPhoneResponse } from './ogabassey-phone-response';

afterEach(() => vi.unstubAllEnvs());
it('links to the resolved storefront in a real plain text reply even with an unrelated request origin', async () => {
  vi.stubEnv('EKAETTE_DEVICE_MERCHANT_IDS', 'merchant-2');
  vi.stubEnv('NEXT_PUBLIC_ROOT_DOMAIN', 'usebaci.com');
  const response = await tryOgabasseyPhoneResponse(
    new Request('https://untrusted.example/api/chat'),
    messages,
    { ...tenant, merchantSlug: 'second-shop', merchantId: 'merchant-2' },
    2000
  );
  const text = await response?.text();
  expect(text).toContain('https://second-shop.usebaci.com/phones/iphone-11');
  expect(text).not.toMatch(/ogabassey|untrusted|—/);
});
