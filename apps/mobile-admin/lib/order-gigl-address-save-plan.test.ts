import { describe, expect, it } from 'vitest';
import { planOrderGiglAddressSave } from './order-gigl-address-save-plan';

const receiver = {
  address: '1 Allen Avenue',
  city: 'Ikeja',
  phone: '08012345678',
  state: 'Lagos',
};

const storedAddress = {
  address: '1 Allen Avenue',
  city: 'Ikeja',
  country: 'Nigeria',
  name: 'Ada',
  phone: '08012345678',
  postalCode: '100001',
  state: 'Lagos',
};

it('replaces explicit foreign country metadata when confirming a Nigerian saved address', () => {
  expect(
    planOrderGiglAddressSave(
      {
        customer_name: 'Buyer',
        shipping_address: {
          country: 'United Kingdom',
          countryCode: 'GB',
          country_code: 'GB',
        },
      },
      {
        address: 'Example Road',
        city: 'Ikeja',
        state: 'Lagos',
        country: 'Nigeria',
        countryCode: 'NG',
        phone: '08012345678',
        name: 'Delivery Contact',
      }
    )
  ).toEqual({
    kind: 'save',
    shippingAddress: {
      address: 'Example Road',
      city: 'Ikeja',
      state: 'Lagos',
      country: 'Nigeria',
      countryCode: 'NG',
      phone: '08012345678',
      name: 'Delivery Contact',
    },
  });
});

it('clears stale foreign country metadata when a manual edit replaces it with a Nigerian destination', () => {
  const plan = planOrderGiglAddressSave(
    {
      customer_name: 'Buyer',
      shipping_address: {
        address: '10 Downing St',
        city: 'London',
        state: 'Greater London',
        country: 'United Kingdom',
        countryCode: 'GB',
        country_code: 'GB',
      },
    },
    {
      address: '12 Allen Avenue',
      city: 'Ikeja',
      state: 'Lagos',
      phone: '08012345678',
    }
  );
  expect(plan).toEqual({
    kind: 'save',
    shippingAddress: {
      address: '12 Allen Avenue',
      city: 'Ikeja',
      state: 'Lagos',
      name: 'Buyer',
      phone: '08012345678',
    },
  });
});

it('preserves foreign country metadata when editing a foreign destination without country fields', () => {
  expect(
    planOrderGiglAddressSave(
      {
        customer_name: 'Buyer',
        shipping_address: {
          address: '10 Downing St',
          city: 'London',
          state: 'Greater London',
          country: 'United Kingdom',
          countryCode: 'GB',
        },
      },
      {
        address: '20 Baker St',
        city: 'London',
        state: 'Greater London',
        phone: '08012345678',
      }
    )
  ).toEqual({
    kind: 'save',
    shippingAddress: {
      address: '20 Baker St',
      city: 'London',
      state: 'Greater London',
      country: 'United Kingdom',
      countryCode: 'GB',
      name: 'Buyer',
      phone: '08012345678',
    },
  });
});

it('drops stale country text when a non-NG countryCode replaces it without a country name', () => {
  expect(
    planOrderGiglAddressSave(
      {
        customer_name: 'Buyer',
        shipping_address: {
          address: '1 Allen',
          city: 'Ikeja',
          state: 'Lagos',
          country: 'Nigeria',
          countryCode: 'NG',
        },
      },
      {
        address: '10 High St',
        city: 'Accra',
        state: 'Greater Accra',
        countryCode: 'GH',
        phone: '08012345678',
      }
    )
  ).toEqual({
    kind: 'save',
    shippingAddress: {
      address: '10 High St',
      city: 'Accra',
      state: 'Greater Accra',
      countryCode: 'GH',
      name: 'Buyer',
      phone: '08012345678',
    },
  });
});

it('stores the selected saved-address recipient instead of the buyer', () => {
  expect(
    planOrderGiglAddressSave(
      {
        customer_name: 'Buyer',
        shipping_address: { name: 'Previous Contact' },
      },
      {
        address: 'Example Road',
        city: 'Ikeja',
        state: 'Lagos',
        phone: '08012345678',
        name: 'Delivery Contact',
      }
    )
  ).toMatchObject({
    kind: 'save',
    shippingAddress: { name: 'Delivery Contact' },
  });
});

describe('planOrderGiglAddressSave', () => {
  it('keeps numeric legacy recipient names during an address save', () => {
    expect(
      planOrderGiglAddressSave(
        {
          customer_name: 'Ada',
          shipping_address: { ...storedAddress, name: 27 },
        },
        { ...receiver, address: '2 Allen Avenue' }
      )
    ).toMatchObject({ kind: 'save', shippingAddress: { name: 27 } });
  });
  it('needs no save when the receiver already matches the stored address', () => {
    expect(
      planOrderGiglAddressSave(
        { customer_name: 'Ada', shipping_address: storedAddress },
        receiver
      )
    ).toEqual({ kind: 'unchanged' });
  });

  it('saves an imported street under the canonical key when staff confirm it', () => {
    const { address, ...otherFields } = storedAddress;
    expect(
      planOrderGiglAddressSave(
        { shipping_address: { ...otherFields, address_line1: address } },
        receiver
      )
    ).toEqual({
      kind: 'save',
      shippingAddress: { ...storedAddress, address_line1: address },
    });
  });

  it('ignores whitespace-only differences the bind also trims', () => {
    expect(
      planOrderGiglAddressSave(
        { shipping_address: { ...storedAddress, phone: ' 08012345678 ' } },
        receiver
      )
    ).toEqual({ kind: 'unchanged' });
  });

  it('saves typed city and state while keeping other non-destination fields and clearing stale postalCode', () => {
    const { postalCode: _postalCode, ...expected } = storedAddress;
    expect(
      planOrderGiglAddressSave(
        {
          shipping_address: { ...storedAddress, city: '', state: '' },
        },
        receiver
      )
    ).toEqual({
      kind: 'save',
      shippingAddress: expected,
    });
  });

  it('saves the customer phone fallback when the stored delivery phone is blank', () => {
    const plan = planOrderGiglAddressSave(
      {
        customer_phone: '08012345678',
        shipping_address: { ...storedAddress, phone: '' },
      },
      receiver
    );
    expect(plan).toEqual({
      kind: 'save',
      shippingAddress: { ...storedAddress, phone: '08012345678' },
    });
  });

  it('sanitizes typed values before saving them', () => {
    const plan = planOrderGiglAddressSave(
      { shipping_address: { ...storedAddress, city: '' } },
      { ...receiver, city: '  <b>Ikeja</b> ' }
    );
    expect(plan).toMatchObject({
      kind: 'save',
      shippingAddress: { city: 'Ikeja' },
    });
  });

  it.each([
    undefined,
    '',
    '  ',
  ])('backfills a missing delivery name (%s)', (name) => {
    expect(
      planOrderGiglAddressSave(
        {
          customer_name: ' Ada ',
          shipping_address: { ...storedAddress, name },
        },
        receiver
      )
    ).toEqual({ kind: 'save', shippingAddress: storedAddress });
  });

  it('keeps stored values for receiver fields the panel did not send', () => {
    expect(
      planOrderGiglAddressSave(
        {
          shipping_address: {
            address: '1 Allen Avenue',
            latitude: 6.6,
            longitude: 3.35,
            name: 'Ada',
            phone: '',
          },
        },
        {
          address: '1 Allen Avenue',
          latitude: 6.6,
          longitude: 3.35,
          phone: '08012345678',
        }
      )
    ).toEqual({
      kind: 'save',
      shippingAddress: {
        address: '1 Allen Avenue',
        latitude: 6.6,
        longitude: 3.35,
        name: 'Ada',
        phone: '08012345678',
      },
    });
  });

  it('drops a stale map pin and postalCode when the street changes without new coordinates', () => {
    const { postalCode: _postalCode, ...expected } = storedAddress;
    const plan = planOrderGiglAddressSave(
      {
        shipping_address: {
          ...storedAddress,
          address: '',
          latitude: '6.6',
          longitude: '3.35',
        },
      },
      receiver
    );
    expect(plan).toEqual({ kind: 'save', shippingAddress: expected });
  });

  it('drops the old map pin and postalCode when only the city or state changes', () => {
    const { postalCode: _postalCode, ...expected } = storedAddress;
    const plan = planOrderGiglAddressSave(
      {
        shipping_address: { ...storedAddress, latitude: 6.6, longitude: 3.35 },
      },
      { ...receiver, city: 'Lokoja', state: 'Kogi' }
    );
    expect(plan).toEqual({
      kind: 'save',
      shippingAddress: { ...expected, city: 'Lokoja', state: 'Kogi' },
    });
  });

  it('replaces a legacy string address with a complete address object', () => {
    expect(
      planOrderGiglAddressSave(
        { customer_name: 'Ada', shipping_address: '1 Allen Avenue' },
        receiver
      )
    ).toEqual({
      kind: 'save',
      shippingAddress: { ...receiver, name: 'Ada' },
    });
  });

  it('can replace the delivery details for an unbooked wallet quote', () => {
    expect(
      planOrderGiglAddressSave(
        {
          selected_quote_id: 'quote-1',
          shipping_funding_source: 'merchant_wallet',
          shipping_address: { ...storedAddress, phone: '08011111111' },
        },
        receiver
      )
    ).toEqual({ kind: 'save', shippingAddress: storedAddress });
  });

  it.each([
    ['a saved non-wallet quote', { selected_quote_id: 'quote-1' }],
    [
      'a booked wallet shipment',
      {
        selected_quote_id: 'quote-1',
        shipping_funding_source: 'merchant_wallet',
        shipment_id: 'shipment-1',
      },
    ],
    [
      'checkout-funded shipping',
      { shipping_funding_source: 'customer_checkout' },
    ],
  ])('never rewrites an order with %s', (_case, lock) => {
    expect(
      planOrderGiglAddressSave(
        { ...lock, shipping_address: { ...storedAddress, city: '' } },
        receiver
      )
    ).toEqual({ kind: 'locked' });
  });

  it('preserves explicit foreign country metadata when only street changes on a colliding state name and clears stale postalCode', () => {
    const { postalCode: _postalCode, ...expected } = storedAddress;
    expect(
      planOrderGiglAddressSave(
        {
          shipping_address: {
            ...storedAddress,
            country: 'Ghana',
            countryCode: 'GH',
            state: 'Lagos',
          },
        },
        { ...receiver, address: '22 Oxford Street' }
      )
    ).toEqual({
      kind: 'save',
      shippingAddress: {
        ...expected,
        address: '22 Oxford Street',
        country: 'Ghana',
        countryCode: 'GH',
        state: 'Lagos',
      },
    });
  });

  it('clears stale foreign country metadata and postalCode when state changes to a Nigerian state without explicit country', () => {
    const {
      country: _country,
      postalCode: _postalCode,
      ...expected
    } = storedAddress;
    expect(
      planOrderGiglAddressSave(
        {
          shipping_address: {
            ...storedAddress,
            country: 'Ghana',
            countryCode: 'GH',
            state: 'Greater Accra',
          },
        },
        { ...receiver, state: 'Lagos' }
      )
    ).toEqual({
      kind: 'save',
      shippingAddress: expected,
    });
  });

  it('preserves stored country when normalizing a matching legacy country_code without an incoming country name', () => {
    expect(
      planOrderGiglAddressSave(
        {
          shipping_address: {
            ...storedAddress,
            country: 'Ghana',
            country_code: 'gh',
          },
        },
        { ...receiver, countryCode: 'GH' }
      )
    ).toEqual({
      kind: 'save',
      shippingAddress: {
        ...storedAddress,
        country: 'Ghana',
        countryCode: 'GH',
      },
    });
  });
});
