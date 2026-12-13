import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getGiftCardPilotReviewConfig } from './pilot-wallet-review-config';

vi.mock('server-only', () => ({}));

const userId = '550e8400-e29b-41d4-a716-446655440000';

describe('getGiftCardPilotReviewConfig', () => {
  beforeEach(() => {
    vi.stubEnv('OGABASSEY_GIFT_CARD_PREVIEW', 'true');
    vi.stubEnv('OGABASSEY_GIFT_CARD_PILOT', 'false');
    vi.stubEnv('GIFT_CARD_PILOT_USER_ID', userId);
    vi.stubEnv('GIFT_CARD_PILOT_PRODUCT_ID', undefined);
    vi.stubEnv('GIFT_CARD_PILOT_ORDER_ID', undefined);
    vi.stubEnv('GIFT_CARD_PILOT_APPROVED_KOBO', undefined);
    vi.stubEnv('GIFT_CARD_WALLET_QUOTE_HMAC', undefined);
    vi.stubEnv(
      'OGABASSEY_GIFT_CARD_PREVIEW_USD_CENTS',
      '{"2844":1027,"3633":442}'
    );
    vi.stubEnv('OGABASSEY_GIFT_CARD_PREVIEW_MARKUP_BPS', '1000');
    vi.stubEnv('JUICYWAY_EXCHANGE_RATE_READ_KEY', ' test-key ');
  });

  afterEach(() => vi.unstubAllEnvs());

  it('permits the configured customer to review pricing without debit configuration', () => {
    expect(getGiftCardPilotReviewConfig()).toEqual({
      userId,
      productId: '2844',
      usdCents: 1027,
      markup: 1000,
      rateKey: 'test-key',
    });
  });

  it('uses the explicit pilot SKU and accepts a zero markup', () => {
    vi.stubEnv('GIFT_CARD_PILOT_PRODUCT_ID', '3633');
    vi.stubEnv('OGABASSEY_GIFT_CARD_PREVIEW_MARKUP_BPS', '0');
    expect(getGiftCardPilotReviewConfig()).toMatchObject({
      productId: '3633',
      usdCents: 442,
      markup: 0,
    });
  });

  it.each([
    ['OGABASSEY_GIFT_CARD_PREVIEW', 'false'],
    ['GIFT_CARD_PILOT_USER_ID', 'invalid-user'],
    ['GIFT_CARD_PILOT_PRODUCT_ID', '3006'],
    ['OGABASSEY_GIFT_CARD_PREVIEW_USD_CENTS', '{"2844":1026}'],
    ['JUICYWAY_EXCHANGE_RATE_READ_KEY', ' '],
    ['OGABASSEY_GIFT_CARD_PREVIEW_MARKUP_BPS', ' '],
    ['OGABASSEY_GIFT_CARD_PREVIEW_MARKUP_BPS', '-1'],
    ['OGABASSEY_GIFT_CARD_PREVIEW_MARKUP_BPS', '1.5'],
  ])('rejects %s with value %s', (key, value) => {
    vi.stubEnv(key, value);
    expect(getGiftCardPilotReviewConfig()).toBeNull();
  });
});
