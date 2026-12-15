export type GiftCardMarket = {
  slug: string;
  name: string;
  currency: string;
  index: boolean;
  accountRequirement?: string;
  redeemUrl?: string;
  // Face value and exact Petrock product ID. Checkout pricing is separate.
  amounts: readonly (readonly [amount: number, productId: string])[];
};

type GiftCardFamily = {
  slug: string;
  brand: string;
  name: string;
  account: string;
  use: string;
  redeemUrl: string;
  markets: readonly GiftCardMarket[];
};

export const giftCardCatalogPath = '/gift-cards';

// Only reviewed mappings belong here. A new brand or market uses the same
// page, sitemap and variant logic without publishing raw supplier entries.
export const giftCardFamilies: readonly GiftCardFamily[] = [
  {
    slug: 'playstation-store',
    brand: 'PlayStation',
    name: 'PlayStation Store Gift Cards',
    account: 'PlayStation account',
    use: 'Add funds to your PlayStation Store wallet for games, add-ons and eligible purchases.',
    redeemUrl:
      'https://www.playstation.com/en-us/support/store/redeem-ps-store-voucher-code/',
    markets: [
      {
        slug: 'us',
        name: 'United States',
        currency: 'USD',
        index: true,
        amounts: [
          [4, '3633'],
          [10, '2844'],
          [25, '2406'],
          [50, '2401'],
          [75, '2402'],
          [100, '2400'],
          [150, '2403'],
          [200, '2404'],
          [250, '2405'],
        ],
      },
    ],
  },
  {
    slug: 'nintendo-eshop',
    brand: 'Nintendo',
    name: 'Nintendo eShop Gift Cards',
    account: 'Nintendo Account',
    use: 'Add Nintendo eShop balance for digital games and other eligible eShop purchases.',
    redeemUrl:
      'https://en-americas-support.nintendo.com/app/answers/detail/a_id/1983',
    markets: [
      {
        slug: 'us',
        name: 'United States',
        currency: 'USD',
        index: true,
        redeemUrl:
          'https://en-americas-support.nintendo.com/app/answers/detail/a_id/22327',
        amounts: [
          [10, '2667'],
          [20, '2668'],
          [35, '2669'],
          [50, '2670'],
        ],
      },
      {
        slug: 'gb',
        name: 'United Kingdom',
        currency: 'GBP',
        index: false,
        amounts: [
          [15, '2082'],
          [25, '2083'],
          [50, '2084'],
          [75, '2085'],
        ],
      },
      {
        slug: 'fr',
        name: 'France',
        currency: 'EUR',
        index: false,
        amounts: [
          [15, '2065'],
          [50, '2066'],
        ],
      },
    ],
  },
  {
    slug: 'xbox',
    brand: 'Xbox',
    name: 'Xbox Gift Cards',
    account: 'Microsoft or Xbox account',
    use: 'Add credit to your Microsoft account for eligible Xbox and Microsoft Store purchases.',
    redeemUrl:
      'https://support.microsoft.com/en-us/accounts-billing/redeem-a-gift-card-or-code-to-your-microsoft-account',
    markets: [
      {
        slug: 'us',
        name: 'United States',
        currency: 'USD',
        index: true,
        amounts: [
          [5, '2067'],
          [10, '2068'],
          [15, '2069'],
          [20, '2070'],
          [25, '2071'],
          [50, '2072'],
          [100, '2073'],
        ],
      },
    ],
  },
];

export function getGiftCardFamily(slug: string) {
  return giftCardFamilies.find((family) => family.slug === slug);
}

export function getGiftCardCatalogPath(
  family: GiftCardFamily,
  market?: GiftCardMarket
) {
  const path = `${giftCardCatalogPath}/${family.slug}`;
  return market ? `${path}/${market.slug}` : path;
}

export function getIndexableGiftCardPaths() {
  return [
    giftCardCatalogPath,
    ...giftCardFamilies.flatMap((family) => {
      const approved = family.markets.filter(
        (market) => market.index && market.amounts.length > 0
      );
      return approved.length > 0
        ? [
            getGiftCardCatalogPath(family),
            ...approved.map((market) => getGiftCardCatalogPath(family, market)),
          ]
        : [];
    }),
  ];
}

export function getGiftCardAmount(
  market: GiftCardMarket,
  amount: string | string[] | undefined
) {
  return typeof amount === 'string'
    ? market.amounts.find(([faceValue]) => String(faceValue) === amount)
    : undefined;
}
