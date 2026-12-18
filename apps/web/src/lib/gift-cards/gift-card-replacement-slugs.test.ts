import { expect, it } from 'vitest';
import { giftCardReplacementSlugs } from './gift-card-replacement-slugs';

it('binds only the two US PlayStation replacement paths to distinct supplier products', () => {
  expect([...giftCardReplacementSlugs]).toEqual([
    ['playstation-store-us-gift-card-4', '3633'],
    ['playstation-store-us-gift-card-10', '2844'],
  ]);
});
