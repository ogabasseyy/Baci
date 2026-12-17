import { afterEach, expect, it, vi } from 'vitest';
import { merchantShopping } from './merchant-shopping';

afterEach(() => vi.unstubAllEnvs());
const tenant = {
  merchantId: '11111111-1111-4111-8111-111111111111',
  merchantSlug: 'second-shop',
};
it('only enables an installed catalogue adapter for the resolved merchant', () => {
  vi.stubEnv('EKAETTE_DEVICE_MERCHANT_IDS', tenant.merchantId);
  expect(merchantShopping(tenant)).toBe(true);
  expect(
    merchantShopping({
      ...tenant,
      merchantId: '22222222-2222-4222-8222-222222222222',
    })
  ).toBe(false);
  expect(
    merchantShopping({ ...tenant, merchantId: '', merchantSlug: 'another' })
  ).toBe(false);
});
