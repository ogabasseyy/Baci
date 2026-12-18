import { describe, expect, it } from '@jest/globals';
import {
  formatCheckoutAddress,
  readCheckoutLocation,
} from './checkout-address-location';

describe('one-field delivery address', () => {
  it.each([
    ['12 Allen Ave, Ikeja, Lagos', 'Ikeja', 'Lagos'],
    ['2 Marina, Lagos, Lagos State, Nigeria', 'Lagos', 'Lagos'],
    ['5 Test Way, Port Harcourt 500001, rivers', 'Port Harcourt', 'Rivers'],
    ['10 Test Road, Wuse 2, Abuja', 'Wuse 2', 'FCT'],
    ['10 Test Road, Maitama, Federal Capital Territory', 'Maitama', 'FCT'],
    ['2 First Street, Uyo, Akwa Ibom', 'Uyo', 'Akwa Ibom'],
  ])('reads %s without a location list request', (text, city, state) => {
    expect(readCheckoutLocation(text)).toEqual({ city, state });
    expect(formatCheckoutAddress(text, city, state)).toBe(text);
  });
  it.each([
    '12 Allen Ave, Lagos',
    'Ikeja, Lagos, Nigeria',
    '12 Allen Ave, Ikeja, Lag',
    '12 Allen Ave, , Lagos',
    '12 Allen Ave, 123456, Lagos',
    '12 Allen Ave, Ikeja, Lagos, Ghana',
  ])('does not guess a destination for %s', (text) => {
    expect(readCheckoutLocation(text)).toEqual({ city: '', state: '' });
  });
  it('keeps the locality in a street-only saved address', () => {
    expect(formatCheckoutAddress('12 First Street', 'Ikeja', 'Lagos')).toBe(
      '12 First Street, Ikeja, Lagos'
    );
  });

  it('does not repeat the state when Google reports it as the locality', () => {
    const address = '2 First Street, Ikeja, Lagos, Nigeria';
    expect(formatCheckoutAddress(address, 'Lagos', 'Lagos')).toBe(address);
  });
});
