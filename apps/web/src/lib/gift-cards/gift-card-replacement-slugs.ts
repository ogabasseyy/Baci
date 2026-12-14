// Retain artwork even after the legacy storefront product is archived.
export const giftCardReplacementListings: ReadonlyMap<
  string,
  { id: string; image: string }
> = new Map([
  [
    'playstation-store-us-gift-card-4',
    {
      id: '3633',
      image:
        'https://cdn.ogabassey.com/core-assets/products/migrated/playstation-gift-card-official-4a60cb194c3d.webp',
    },
  ],
  [
    'playstation-store-us-gift-card-10',
    {
      id: '2844',
      image:
        'https://cdn.ogabassey.com/core-assets/products/migrated/psn-us-10-08d444cceec8.webp',
    },
  ],
]);

export const giftCardReplacementSlugs: ReadonlyMap<string, string> = new Map(
  Array.from(giftCardReplacementListings, ([slug, listing]) => [
    slug,
    listing.id,
  ])
);
