import { expect, it } from 'vitest';
import { buildGiftCardCatalogMetadata } from './build-gift-card-catalog-metadata';

it('honours excluded markets', () =>
  expect(
    buildGiftCardCatalogMetadata({
      title: 'Nintendo',
      description: 'UK',
      canonical: 'https://ogabassey.com/gift-cards/brands/nintendo-eshop/gb',
      index: false,
    }).robots
  ).toMatchObject({ googleBot: { index: false } }));
