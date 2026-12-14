import { afterEach, expect, it, vi } from 'vitest';
import { giftCardReplacementSlugs } from '@/lib/gift-cards/gift-card-replacement-slugs';
import { getGiftCardPreviewCatalog } from '@/lib/gift-cards/preview-catalog';
import {
  giftCardRedemption,
  giftCardReplacementImages,
} from './gift-card-storefront-details';

afterEach(() => vi.unstubAllEnvs());

it('specifies the US account and HTTPS issuer for each configured brand', () => {
  vi.stubEnv(
    'OGABASSEY_GIFT_CARD_PREVIEW_USD_CENTS',
    '{"3007":630,"3006":1080,"2376":535,"2379":1049,"2067":530,"2068":1005,"2844":1027,"3633":442}'
  );
  const cards = getGiftCardPreviewCatalog();
  expect(cards).toHaveLength(8);
  const detailsByBrand = {
    Amazon: ['Amazon.com', 'www.amazon.com'],
    'Google Play': ['US Google Play', 'play.google.com'],
    'Xbox Live': ['US Microsoft or Xbox', 'redeem.microsoft.com'],
    'PlayStation Store': ['US PlayStation', 'www.playstation.com'],
  } as const;

  for (const { brand } of cards) {
    const [account, hostname] = detailsByBrand[brand];
    const details = giftCardRedemption[brand];
    expect(details.account).toContain(account);
    const destination = new URL(details.link);
    expect(destination.protocol).toBe('https:');
    expect(destination.hostname).toBe(hostname);
  }
});

it('keeps a distinct CDN image for every dedicated digital listing', () => {
  expect(new Set(giftCardReplacementImages.keys())).toEqual(
    new Set(giftCardReplacementSlugs.values())
  );
  expect(new Set(giftCardReplacementImages.values()).size).toBe(
    giftCardReplacementImages.size
  );
  for (const image of giftCardReplacementImages.values()) {
    expect(new URL(image).origin).toBe('https://cdn.ogabassey.com');
  }
});
