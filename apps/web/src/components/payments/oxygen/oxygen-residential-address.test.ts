import { expect, it } from 'vitest';
import { bookingHomeAddress } from './oxygen-residential-address';

it('uses only the five booking address fields without mutating the input', () => {
  const home = {
    state: 'Lagos',
    lga: 'Ikeja',
    city: 'Oregun',
    street: 'Olumo Street',
    house_number: '12',
  };
  const proofAddress = Object.freeze({ ...home, landmark: 'Blue gate' });
  expect(bookingHomeAddress(proofAddress)).toEqual(home);
  expect(proofAddress).toEqual({ ...home, landmark: 'Blue gate' });
});
