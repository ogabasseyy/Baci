import { readFileSync } from 'node:fs';
import { afterEach, expect, it, vi } from 'vitest';
import {
  getPilotGiftCardOffer,
  PILOT_PRODUCT_ID,
} from './get-pilot-gift-card-offer';
import { getGiftCardPreviewCatalog } from './preview-catalog';

afterEach(() => vi.unstubAllEnvs());

it('returns only the approved PlayStation offers and their SKU-specific limits', () => {
  expect(getPilotGiftCardOffer(PILOT_PRODUCT_ID)).toEqual({
    usdCents: 1027,
    denomination: 10,
    minKobo: 1_000_000,
    maxKobo: 3_000_000,
  });
  expect(getPilotGiftCardOffer('3633')).toEqual({
    usdCents: 442,
    denomination: 4,
    minKobo: 300_000,
    maxKobo: 999_999,
  });
  expect(getPilotGiftCardOffer('3007')).toBeUndefined();
});

it('keeps pilot catalog prices and database wallet ranges aligned for both PlayStation SKUs', () => {
  vi.stubEnv(
    'OGABASSEY_GIFT_CARD_PREVIEW_USD_CENTS',
    '{"2844":1027,"3633":442}'
  );
  const migration = readFileSync(
    new URL(
      '../../../../../supabase/migrations/20261202174500_bind_us_four_dollar_playstation_wallet_pilot.sql',
      import.meta.url
    ),
    'utf8'
  );
  const catalog = getGiftCardPreviewCatalog();
  expect(catalog.map(({ id }) => id)).toEqual(['2844', '3633']);
  for (const { id, usdCents } of catalog) {
    const offer = getPilotGiftCardOffer(id);
    expect(offer?.usdCents).toBe(usdCents);
    expect(migration).toContain(
      `p_product_id = '${id}' AND p_amount_kobo BETWEEN ${offer?.minKobo} AND ${offer?.maxKobo}`
    );
  }
});
