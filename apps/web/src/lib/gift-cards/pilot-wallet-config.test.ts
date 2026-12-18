import { afterEach, expect, it, vi } from 'vitest';
import { getGiftCardPilotConfig } from './pilot-wallet-config';

afterEach(() => vi.unstubAllEnvs());

it('requires explicit opt-in and derives a separate presentation key', () => {
  const quoteKey = 'fixture'.repeat(6);
  const orderId = '50000000-0000-4000-8000-000000000001';
  vi.stubEnv('OGABASSEY_GIFT_CARD_PILOT', 'false');
  vi.stubEnv('GIFT_CARD_PILOT_USER_ID', '10000000-0000-4000-8000-000000000001');
  vi.stubEnv('GIFT_CARD_PILOT_ORDER_ID', orderId);
  vi.stubEnv('GIFT_CARD_WALLET_QUOTE_HMAC', quoteKey);
  vi.stubEnv('GIFT_CARD_PILOT_APPROVED_KOBO', '1655000');
  expect(getGiftCardPilotConfig()).toBeNull();

  vi.stubEnv('OGABASSEY_GIFT_CARD_PILOT', 'true');
  const config = getGiftCardPilotConfig();
  expect(config?.orderId).toBe(orderId);
  expect(config?.approvedKobo).toBe(1655000);
  expect(config?.presentationKey).toMatch(/^[a-f0-9]{64}$/);
  expect(config?.presentationKey).not.toBe(quoteKey);
});

it.each([
  undefined,
  '1655000.5',
  '999999',
  '3000001',
  '16550000',
])('fails closed for invalid pilot amount %s', (amount) => {
  vi.stubEnv('OGABASSEY_GIFT_CARD_PILOT', 'true');
  vi.stubEnv('GIFT_CARD_PILOT_USER_ID', '10000000-0000-4000-8000-000000000001');
  vi.stubEnv(
    'GIFT_CARD_PILOT_ORDER_ID',
    '50000000-0000-4000-8000-000000000001'
  );
  vi.stubEnv('GIFT_CARD_WALLET_QUOTE_HMAC', 'fixture'.repeat(6));
  vi.stubEnv('GIFT_CARD_PILOT_APPROVED_KOBO', amount);
  expect(getGiftCardPilotConfig()).toBeNull();
});

it('requires a known card and uses the lower bound for the US $4 pilot', () => {
  vi.stubEnv('OGABASSEY_GIFT_CARD_PILOT', 'true');
  vi.stubEnv('GIFT_CARD_PILOT_USER_ID', '10000000-0000-4000-8000-000000000001');
  vi.stubEnv(
    'GIFT_CARD_PILOT_ORDER_ID',
    '50000000-0000-4000-8000-000000000001'
  );
  vi.stubEnv('GIFT_CARD_WALLET_QUOTE_HMAC', 'fixture'.repeat(6));
  vi.stubEnv('GIFT_CARD_PILOT_APPROVED_KOBO', '705025');
  vi.stubEnv('GIFT_CARD_PILOT_PRODUCT_ID', '3633');
  expect(getGiftCardPilotConfig()).toMatchObject({
    productId: '3633',
    approvedKobo: 705025,
  });
  vi.stubEnv('GIFT_CARD_PILOT_PRODUCT_ID', '2844');
  expect(getGiftCardPilotConfig()).toBeNull();
  vi.stubEnv('GIFT_CARD_PILOT_PRODUCT_ID', '3007');
  expect(getGiftCardPilotConfig()).toBeNull();
});
