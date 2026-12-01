import { afterEach, expect, it, vi } from 'vitest';
import {
  getGiftCardPilotConfig,
  getGiftCardPilotEconomics,
} from './pilot-wallet-config';

afterEach(() => vi.unstubAllEnvs());

it('requires explicit opt-in and derives a separate presentation key', () => {
  const quoteKey = 'fixture'.repeat(6);
  const orderId = '50000000-0000-4000-8000-000000000001';
  vi.stubEnv('OGABASSEY_GIFT_CARD_PILOT', 'false');
  vi.stubEnv('GIFT_CARD_PILOT_USER_ID', '10000000-0000-4000-8000-000000000001');
  vi.stubEnv('GIFT_CARD_PILOT_ORDER_ID', orderId);
  vi.stubEnv('GIFT_CARD_WALLET_QUOTE_HMAC', quoteKey);
  vi.stubEnv('GIFT_CARD_PILOT_APPROVED_KOBO', '1655000');
  vi.stubEnv('GIFT_CARD_PILOT_SUPPLIER_USD_CENTS', '1027');
  expect(getGiftCardPilotConfig()).toBeNull();

  vi.stubEnv('OGABASSEY_GIFT_CARD_PILOT', 'true');
  const config = getGiftCardPilotConfig();
  expect(config?.orderId).toBe(orderId);
  expect(config?.presentationKey).toMatch(/^[a-f0-9]{64}$/);
  expect(config?.presentationKey).not.toBe(quoteKey);
});

it('uses explicit pilot economics and rejects malformed settings', () => {
  vi.stubEnv('GIFT_CARD_PILOT_APPROVED_KOBO', '1655000');
  vi.stubEnv('GIFT_CARD_PILOT_SUPPLIER_USD_CENTS', '1027');
  expect(getGiftCardPilotEconomics()).toEqual({
    approvedKobo: 1655000,
    supplierUsdCents: 1027,
  });

  vi.stubEnv('GIFT_CARD_PILOT_APPROVED_KOBO', '1655000.5');
  expect(getGiftCardPilotEconomics()).toBeNull();
});

it.each([
  'GIFT_CARD_PILOT_APPROVED_KOBO',
  'GIFT_CARD_PILOT_SUPPLIER_USD_CENTS',
])('fails closed when %s is missing', (name) => {
  vi.stubEnv('GIFT_CARD_PILOT_APPROVED_KOBO', '1655000');
  vi.stubEnv('GIFT_CARD_PILOT_SUPPLIER_USD_CENTS', '1027');
  vi.stubEnv(name, undefined);
  expect(getGiftCardPilotEconomics()).toBeNull();
});
