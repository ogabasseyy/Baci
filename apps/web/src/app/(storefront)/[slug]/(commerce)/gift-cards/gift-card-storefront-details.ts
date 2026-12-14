import type { getGiftCardPreviewCatalog } from '@/lib/gift-cards/preview-catalog';

type GiftCardBrand = ReturnType<
  typeof getGiftCardPreviewCatalog
>[number]['brand'];

export const giftCardRedemption: Record<
  GiftCardBrand,
  { account: string; link: string; use: string }
> = {
  Amazon: {
    account: 'Amazon.com account',
    link: 'https://www.amazon.com/gc/redeem',
    use: 'Adds gift card balance on Amazon.com.',
  },
  'Google Play': {
    account: 'US Google Play account',
    link: 'https://play.google.com/redeem',
    use: 'Adds Google Play balance.',
  },
  'Xbox Live': {
    account: 'US Microsoft or Xbox account',
    link: 'https://redeem.microsoft.com/',
    use: 'Adds Microsoft Store balance.',
  },
  'PlayStation Store': {
    account: 'US PlayStation account',
    link: 'https://www.playstation.com/en-us/support/store/redeem-ps-store-voucher-code/',
    use: 'Adds PlayStation Store wallet funds.',
  },
};

// Digital listings keep their artwork when the old storefront products are archived.
export const giftCardReplacementImages = new Map([
  [
    '2844',
    'https://cdn.ogabassey.com/core-assets/products/migrated/psn-us-10-08d444cceec8.webp',
  ],
  [
    '3633',
    'https://cdn.ogabassey.com/core-assets/products/migrated/playstation-gift-card-official-4a60cb194c3d.webp',
  ],
]);
