import { expect, it } from 'vitest';
import {
  oxygenBookingHomeAddressSchema,
  oxygenRuntimeActionSchema,
} from './runtime';

const homeAddress = {
  street: 'Olumo Street',
  city: 'Oregun',
  state: 'Lagos',
  lga: 'Ikeja',
  house_number: '12',
};
const book = { action: 'book', equityPercentage: 25, tenure: 3 };

it.each(Object.keys(homeAddress))('requires a nonblank %s', (key) => {
  expect(
    oxygenBookingHomeAddressSchema.safeParse({
      ...homeAddress,
      [key]: ' ',
    }).success
  ).toBe(false);
});

it('trims booking address fields and rejects proof-only fields', () => {
  expect(
    oxygenBookingHomeAddressSchema.parse({
      ...homeAddress,
      street: ' Olumo Street ',
    })
  ).toEqual(homeAddress);
  expect(
    oxygenBookingHomeAddressSchema.safeParse({
      ...homeAddress,
      landmark: 'Gate',
    }).success
  ).toBe(false);
});

it('parses addresses on book actions while accepting legacy book payloads', () => {
  expect(oxygenRuntimeActionSchema.parse(book)).toEqual(book);
  expect(oxygenRuntimeActionSchema.parse({ ...book, homeAddress })).toEqual({
    ...book,
    homeAddress,
  });
});
