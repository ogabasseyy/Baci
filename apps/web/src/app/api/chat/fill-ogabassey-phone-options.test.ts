import { expect, it } from 'vitest';
import { fillMissingOptions } from './fill-ogabassey-phone-options';
import { parsePhoneOptions } from './ogabassey-phone-options';

it('keeps an explicit capacity and inherits only absent criteria', () => {
  expect(
    fillMissingOptions(
      parsePhoneOptions('256GB'),
      parsePhoneOptions('128GB blue used')
    )
  ).toEqual({ storage: [256], colors: ['blue'], conditions: ['used'] });
});
