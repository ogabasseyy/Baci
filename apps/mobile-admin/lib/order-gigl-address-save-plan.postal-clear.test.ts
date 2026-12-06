import { describe, expect, it } from 'vitest';
import { planOrderGiglAddressSave } from './order-gigl-address-save-plan';

const receiver = {
  address: '10 Downing St',
  city: 'London',
  country: 'United Kingdom',
  countryCode: 'GB',
  phone: '08012345678',
  state: 'Greater London',
};

const storedAddress = {
  address: '10 Downing St',
  city: 'London',
  country: 'United Kingdom',
  countryCode: 'GB',
  name: 'Ada',
  phone: '08012345678',
  postalCode: 'SW1A 2AA',
  state: 'Greater London',
};

describe('planOrderGiglAddressSave explicit postal code clearing', () => {
  it('deletes stored postalCode and postal_code when postalCode is explicitly cleared without other destination changes', () => {
    const { postalCode: _postalCode, ...expected } = storedAddress;
    expect(
      planOrderGiglAddressSave(
        {
          customer_name: 'Ada',
          shipping_address: {
            ...storedAddress,
            postal_code: 'SW1A 2AA',
          },
        },
        { ...receiver, postalCode: '' }
      )
    ).toEqual({
      kind: 'save',
      shippingAddress: expected,
    });
  });

  it('deletes a legacy-only postal_code when postalCode is explicitly cleared', () => {
    const { postalCode: _postalCode, ...expected } = storedAddress;
    expect(
      planOrderGiglAddressSave(
        {
          customer_name: 'Ada',
          shipping_address: {
            ...expected,
            postal_code: 'SW1A 2AA',
          },
        },
        { ...receiver, postalCode: '   ' }
      )
    ).toEqual({
      kind: 'save',
      shippingAddress: expected,
    });
  });

  it('preserves stored postalCode when receiver omits postalCode and destination is unchanged', () => {
    expect(
      planOrderGiglAddressSave(
        {
          customer_name: 'Ada',
          shipping_address: storedAddress,
        },
        receiver
      )
    ).toEqual({ kind: 'unchanged' });
  });

  it('stays unchanged when postalCode is explicitly empty and no stored postcode exists', () => {
    const { postalCode: _postalCode, ...withoutPostal } = storedAddress;
    expect(
      planOrderGiglAddressSave(
        {
          customer_name: 'Ada',
          shipping_address: withoutPostal,
        },
        { ...receiver, postalCode: '' }
      )
    ).toEqual({ kind: 'unchanged' });
  });
});
