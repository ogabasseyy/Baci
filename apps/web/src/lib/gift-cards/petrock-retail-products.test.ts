import { expect, it } from 'vitest';
import {
  findPetrockRetailProduct,
  petrockRetailProducts,
} from './petrock-retail-products';

it('maps every reviewed US code to a unique supplier product', () => {
  expect(petrockRetailProducts.map((card) => card.id).sort()).toEqual(
    ['3007', '3006', '2376', '2379', '2067', '2068', '2844', '3633'].sort()
  );
  expect(
    new Set(petrockRetailProducts.map((card) => card.supplierName)).size
  ).toBe(8);
  expect(findPetrockRetailProduct('4009')).toBeUndefined();
});
