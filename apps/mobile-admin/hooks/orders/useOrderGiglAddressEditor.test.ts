// @vitest-environment jsdom

import { act, renderHook } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { toCompleteOrderGiglReceiver } from '@/lib/order-gigl-shipping-state';
import { useOrderGiglAddressEditor } from './useOrderGiglAddressEditor';

it('keeps complete pinned locality compact and allows manual correction when reopened', () => {
  const invalidateQuote = vi.fn();
  const { result } = renderHook(() =>
    useOrderGiglAddressEditor({
      orderId: 'order-1',
      preview: false,
      invalidateQuote,
    })
  );
  act(() => result.current.begin());
  act(() =>
    result.current.selectAddressPlace({
      address: 'Plot 14',
      city: 'Ikeja',
      state: 'Lagos',
      latitude: 6.6,
      longitude: 3.35,
    })
  );
  expect(result.current.missingFields).toEqual(['address', 'phone']);

  act(() => result.current.begin());
  expect(result.current.missingFields).toContain('city');
  act(() => result.current.updateAddressField('city', 'Port Harcourt'));
  expect(result.current.addressDraft.latitude).toBeUndefined();
  expect(invalidateQuote).toHaveBeenCalled();
});

it('requires a city before quoting a street selected without locality', () => {
  const { result } = renderHook(() =>
    useOrderGiglAddressEditor({
      initialAddress: {
        city: 'Rumuola Road',
        state: 'Rivers',
        phone: '08012345678',
      },
      orderId: 'order-1',
      preview: false,
      invalidateQuote: vi.fn(),
    })
  );
  act(() => {
    result.current.begin();
    result.current.selectAddressPlace({
      address: 'Rumuola Road',
      city: '',
      state: 'Rivers',
    });
  });
  expect(result.current.addressDraft).toEqual({
    address: 'Rumuola Road',
    city: '',
    state: 'Rivers',
    phone: '08012345678',
  });
  expect(result.current.missingFields).toContain('city');
  expect(
    toCompleteOrderGiglReceiver(result.current.addressDraft)
  ).toBeUndefined();
  act(() => result.current.updateAddressField('city', 'Port Harcourt'));
  expect(
    toCompleteOrderGiglReceiver(result.current.addressDraft)
  ).toMatchObject({
    address: 'Rumuola Road',
    city: 'Port Harcourt',
    state: 'Rivers',
  });
});

it('flags places missing country outside Nigerian states until confirmed', () => {
  const { result } = renderHook(() =>
    useOrderGiglAddressEditor({
      orderId: 'order-1',
      preview: false,
      invalidateQuote: vi.fn(),
    })
  );

  act(() => {
    result.current.begin();
    result.current.selectAddressPlace({
      address: '100 King Street West',
      city: 'Toronto',
      state: 'Ontario',
    });
  });
  expect(result.current.countryUnconfirmedRef.current).toBe(true);

  act(() => result.current.updateAddressField('state', 'Lagos'));
  expect(result.current.countryUnconfirmedRef.current).toBe(false);

  act(() =>
    result.current.selectAddressPlace({
      address: '100 King Street West',
      city: 'Toronto',
      state: 'Ontario',
      countryCode: 'CA',
    })
  );
  expect(result.current.countryUnconfirmedRef.current).toBe(false);

  act(() => {
    result.current.selectAddressPlace({
      address: '100 King Street West',
      city: 'Toronto',
      state: 'Ontario',
      latitude: 43.65,
      longitude: -79.38,
    });
  });
  expect(result.current.countryUnconfirmed).toBe(true);
  act(() =>
    result.current.selectAddressCountry({ code: 'CA', name: 'Canada' })
  );
  expect(result.current.countryUnconfirmed).toBe(false);
  expect(result.current.countryUnconfirmedRef.current).toBe(false);
  expect(result.current.addressDraft).toMatchObject({
    country: 'Canada',
    countryCode: 'CA',
  });
  expect(result.current.addressDraft.latitude).toBeUndefined();
});

it('requires country confirmation for a countryless Nigerian-state place when foreign metadata was stored', () => {
  const { result } = renderHook(() =>
    useOrderGiglAddressEditor({
      initialAddress: {
        address: '10 High St',
        city: 'Lagos',
        state: 'Lagos',
        country: 'United Kingdom',
        countryCode: 'GB',
        phone: '08012345678',
      },
      orderId: 'order-1',
      preview: false,
      invalidateQuote: vi.fn(),
    })
  );

  act(() => {
    result.current.begin();
    result.current.selectAddressPlace({
      address: '12 Allen Avenue',
      city: 'Ikeja',
      state: 'Lagos',
      latitude: 6.6,
      longitude: 3.35,
    });
  });

  expect(result.current.countryUnconfirmed).toBe(true);
  expect(result.current.getSaveError()).toBe(
    'Select a shipping country or pick a place with a country to get a quote.'
  );

  act(() => result.current.updateAddressField('state', 'Lagos'));
  expect(result.current.countryUnconfirmed).toBe(true);

  act(() =>
    result.current.selectAddressCountry({ code: 'NG', name: 'Nigeria' })
  );
  expect(result.current.countryUnconfirmed).toBe(false);
  expect(result.current.getSaveError()).toBeNull();
  expect(result.current.addressDraft).toMatchObject({
    country: 'Nigeria',
    countryCode: 'NG',
  });
});

it('requires country selection when entering a manual non-Nigerian state on a countryless draft', () => {
  const { result } = renderHook(() =>
    useOrderGiglAddressEditor({
      initialAddress: {
        address: '1 Market St',
        city: 'San Francisco',
        phone: '08012345678',
      },
      orderId: 'order-1',
      preview: false,
      invalidateQuote: vi.fn(),
    })
  );

  act(() => {
    result.current.begin();
    result.current.updateAddressField('state', 'California');
  });
  expect(result.current.countryUnconfirmed).toBe(true);
  expect(result.current.getSaveError()).toBe(
    'Select a shipping country or pick a place with a country to get a quote.'
  );

  act(() => result.current.updateAddressField('state', 'Lagos'));
  expect(result.current.countryUnconfirmed).toBe(false);
  expect(result.current.getSaveError()).toBeNull();

  act(() => result.current.updateAddressField('state', 'California'));
  expect(result.current.countryUnconfirmed).toBe(true);

  act(() =>
    result.current.selectAddressCountry({ code: 'US', name: 'United States' })
  );
  expect(result.current.countryUnconfirmed).toBe(false);
  act(() => result.current.updateAddressField('state', 'California'));
  expect(result.current.countryUnconfirmed).toBe(false);
  expect(result.current.getSaveError()).toBeNull();
});

it('flags an existing countryless non-Nigerian state when begin() opens editing', () => {
  const { result } = renderHook(() =>
    useOrderGiglAddressEditor({
      initialAddress: {
        address: '1 Market St',
        city: 'San Francisco',
        state: 'California',
        phone: '08012345678',
      },
      orderId: 'order-1',
      preview: false,
      invalidateQuote: vi.fn(),
    })
  );

  expect(result.current.countryUnconfirmed).toBe(false);
  act(() => result.current.begin());
  expect(result.current.countryUnconfirmed).toBe(true);
  expect(result.current.getSaveError()).toBe(
    'Select a shipping country or pick a place with a country to get a quote.'
  );
});

it('flags conflicting country and countryCode metadata until a country is selected', () => {
  const { result } = renderHook(() =>
    useOrderGiglAddressEditor({
      initialAddress: {
        address: '10 Downing St',
        city: 'London',
        state: 'Lagos',
        country: 'Nigeria',
        countryCode: 'GB',
        phone: '08012345678',
      },
      orderId: 'order-1',
      preview: false,
      invalidateQuote: vi.fn(),
    })
  );

  expect(result.current.getCountryError()).toBe(
    'Select a shipping country or pick a place with a country to get a quote.'
  );
  act(() => result.current.begin());
  expect(result.current.countryUnconfirmed).toBe(true);

  act(() => result.current.updateAddressField('state', 'Lagos'));
  expect(result.current.countryUnconfirmed).toBe(true);

  act(() =>
    result.current.selectAddressCountry({ code: 'GB', name: 'United Kingdom' })
  );
  expect(result.current.countryUnconfirmed).toBe(false);
  expect(result.current.getCountryError()).toBeNull();
  expect(result.current.getSaveError()).toBeNull();
});
