import { expect, it } from 'vitest';
import { giftCardFamilies } from './catalog-pages';

it('has one SKU per market and amount and no duplicated SKU across markets', () => {
  const ids: string[] = [];
  for (const { markets } of giftCardFamilies) {
    for (const { amounts } of markets) {
      expect(new Set(amounts.map(([amount]) => amount)).size).toBe(
        amounts.length
      );
      ids.push(...amounts.map(([, id]) => id));
    }
  }
  expect(new Set(ids).size).toBe(ids.length);
});
