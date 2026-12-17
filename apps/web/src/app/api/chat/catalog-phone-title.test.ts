import { expect, it } from 'vitest';
import { catalogPhoneTitle } from './catalog-phone-title';

it('distinguishes a configured model from accessories and conflicting manufacturers', () => {
  expect(catalogPhoneTitle('Apple iPhone 15 512GB')).toEqual({
    model: 'iphone 15',
    suffix: '512GB',
  });
  expect(catalogPhoneTitle('Samsung iPhone 15')).toBeUndefined();
  expect(catalogPhoneTitle('iPhone 15 case')).toBeUndefined();
});
