import { afterEach, expect, it, vi } from 'vitest';
import { getGiftCardEmailConfig } from './email-config';

afterEach(() => vi.unstubAllEnvs());

it('requires a mail token', () => {
  vi.stubEnv('ZEPTOMAIL_TOKEN', ' ');
  expect(getGiftCardEmailConfig('order-id')).toBeUndefined();
});

it('resolves the configured mail sender and a private order link', () => {
  vi.stubEnv('ZEPTOMAIL_TOKEN', ' fake-token ');
  vi.stubEnv('ZEPTOMAIL_FROM_DOMAIN', ' merchant.example ');
  expect(getGiftCardEmailConfig('order-id')).toEqual({
    token: 'fake-token',
    from: { address: 'orders@merchant.example', name: 'Ogabassey Orders' },
    orderUrl: 'https://ogabassey.com/gift-cards/orders/order-id',
  });
});

it('preserves the platform sender fallback', () => {
  vi.stubEnv('ZEPTOMAIL_TOKEN', 'fake-token');
  vi.stubEnv('ZEPTOMAIL_FROM_DOMAIN', '');
  expect(getGiftCardEmailConfig('order-id')?.from.address).toBe(
    'orders@usebaci.com'
  );
});
