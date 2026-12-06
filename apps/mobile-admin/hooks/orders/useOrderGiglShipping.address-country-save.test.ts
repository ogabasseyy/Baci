// @vitest-environment jsdom

import { act } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { OrderGiglReceiver } from '@/lib/order-gigl-shipping';
import {
  differsFromStored,
  flushPromises,
  renderBoundQuote,
  server,
  trim,
} from './useOrderGiglShipping.address-save.test-support';
import { quoteResult } from './useOrderGiglShipping.lifecycle.test-support';

describe('useOrderGiglShipping country and postal save handling', () => {
  beforeEach(() => {
    server.getQuote.mockReset();
    server.patch.mockReset();
    server.getQuote.mockImplementation(
      async (_orderId: string, receiver?: OrderGiglReceiver) => {
        if (receiver && differsFromStored(receiver)) {
          throw Object.assign(
            new Error('Order address or items changed since this quote.'),
            { code: 'stale_order_quote_inputs', status: 409 }
          );
        }
        const stored = server.storedAddress;
        if (!trim(stored.city) || !trim(stored.state)) {
          throw Object.assign(new Error('Incomplete'), {
            code: 'ORDER_SHIPPING_ADDRESS_INCOMPLETE',
            missing: [
              ...(trim(stored.city) ? [] : ['city']),
              ...(trim(stored.state) ? [] : ['state']),
            ],
          });
        }
        return quoteResult;
      }
    );
    vi.useFakeTimers();
    vi.setSystemTime('2026-09-01T17:00:00.000Z');
  });

  it('persists a manually selected country and clears stale postal codes before binding', async () => {
    const { result } = renderBoundQuote({
      source: 'physical',
      customer_name: 'Ada',
      customer_phone: '08012345678',
      shipping_address: {
        address: '1 Allen',
        city: 'Ikeja',
        state: 'Lagos',
        postalCode: '100001',
        name: 'Ada',
        phone: '08012345678',
      },
    });
    await flushPromises();

    act(() => {
      result.current.beginAddressEdit?.();
      result.current.updateAddressField('address', '10 Downing St');
      result.current.updateAddressField('city', 'London');
      result.current.updateAddressField('state', 'Greater London');
      result.current.selectAddressCountry({
        code: 'GB',
        name: 'United Kingdom',
      });
    });
    await act(() => result.current.saveAddressAndRequestQuote());

    expect(server.patch).toHaveBeenCalledWith({
      shipping_address: {
        address: '10 Downing St',
        city: 'London',
        country: 'United Kingdom',
        countryCode: 'GB',
        name: 'Ada',
        phone: '08012345678',
        state: 'Greater London',
      },
    });
    expect(result.current.state).toBe('ready');
  });

  it('blocks saving a manually entered non-Nigerian state on a countryless order until country is selected', async () => {
    const { result } = renderBoundQuote({
      source: 'physical',
      customer_name: 'Ada',
      customer_phone: '08012345678',
      shipping_address: {
        address: '1 Allen',
        city: 'Ikeja',
        state: 'Lagos',
        name: 'Ada',
        phone: '08012345678',
      },
    });
    await flushPromises();
    const initialQuotes = server.getQuote.mock.calls.length;

    act(() => {
      result.current.beginAddressEdit?.();
      result.current.updateAddressField('address', '1 Market St');
      result.current.updateAddressField('city', 'San Francisco');
      result.current.updateAddressField('state', 'California');
    });
    await act(() => result.current.saveAddressAndRequestQuote());

    expect(result.current.countryUnconfirmed).toBe(true);
    expect(result.current.error).toBe(
      'Select a shipping country or pick a place with a country to get a quote.'
    );
    expect(server.patch).not.toHaveBeenCalled();
    expect(server.getQuote).toHaveBeenCalledTimes(initialQuotes);

    act(() => {
      result.current.selectAddressCountry({
        code: 'US',
        name: 'United States',
      });
    });
    await act(() => result.current.saveAddressAndRequestQuote());

    expect(server.patch).toHaveBeenCalledWith({
      shipping_address: {
        address: '1 Market St',
        city: 'San Francisco',
        country: 'United States',
        countryCode: 'US',
        name: 'Ada',
        phone: '08012345678',
        state: 'California',
      },
    });
    expect(result.current.state).toBe('ready');
  });

  it('blocks automatic initial quote requests for a countryless non-Nigerian state until country is confirmed', async () => {
    const { result } = renderBoundQuote({
      source: 'physical',
      customer_name: 'Ada',
      customer_phone: '08012345678',
      shipping_address: {
        address: '1 Market St',
        city: 'San Francisco',
        state: 'California',
        name: 'Ada',
        phone: '08012345678',
      },
    });
    await flushPromises();

    expect(server.getQuote).not.toHaveBeenCalled();
    expect(result.current.countryUnconfirmed).toBe(true);
    expect(result.current.state).toBe('missing_address');
    expect(result.current.error).toBe(
      'Select a shipping country or pick a place with a country to get a quote.'
    );

    act(() => {
      result.current.selectAddressCountry({
        code: 'US',
        name: 'United States',
      });
      result.current.updateAddressField('postalCode', '94105');
    });
    await act(() => result.current.saveAddressAndRequestQuote());

    expect(server.patch).toHaveBeenCalledWith({
      shipping_address: {
        address: '1 Market St',
        city: 'San Francisco',
        country: 'United States',
        countryCode: 'US',
        name: 'Ada',
        phone: '08012345678',
        postalCode: '94105',
        state: 'California',
      },
    });
    expect(result.current.state).toBe('ready');
  });

  it('canonicalizes snake-case postal_code and country_code before automatic bound quotes', async () => {
    const { result } = renderBoundQuote({
      source: 'physical',
      customer_name: 'Ada',
      customer_phone: '08012345678',
      shipping_address: {
        address: '10 Downing St',
        city: 'London',
        country: 'United Kingdom',
        country_code: 'gb',
        name: 'Ada',
        phone: '08012345678',
        postal_code: 'SW1A 2AA',
        state: 'Greater London',
      },
    });
    await flushPromises();

    expect(server.patch).toHaveBeenCalledWith({
      shipping_address: {
        address: '10 Downing St',
        city: 'London',
        country: 'United Kingdom',
        countryCode: 'GB',
        name: 'Ada',
        phone: '08012345678',
        postalCode: 'SW1A 2AA',
        state: 'Greater London',
      },
    });
    expect(server.getQuote).toHaveBeenCalledWith(
      'order-1',
      undefined,
      expect.any(AbortSignal)
    );
    expect(result.current.state).toBe('ready');
  });

  it('persists an explicitly cleared postalCode without requiring other destination changes', async () => {
    const { result } = renderBoundQuote({
      source: 'physical',
      customer_name: 'Ada',
      customer_phone: '08012345678',
      shipping_address: {
        address: '10 Downing St',
        city: 'London',
        country: 'United Kingdom',
        countryCode: 'GB',
        name: 'Ada',
        phone: '08012345678',
        postalCode: 'SW1A 2AA',
        postal_code: 'SW1A 2AA',
        state: 'Greater London',
      },
    });
    await flushPromises();
    server.patch.mockClear();

    act(() => {
      result.current.beginAddressEdit?.();
      result.current.updateAddressField('postalCode', '');
    });
    await act(() => result.current.saveAddressAndRequestQuote());

    expect(server.patch).toHaveBeenCalledWith({
      shipping_address: {
        address: '10 Downing St',
        city: 'London',
        country: 'United Kingdom',
        countryCode: 'GB',
        name: 'Ada',
        phone: '08012345678',
        state: 'Greater London',
      },
    });
    expect(result.current.state).toBe('ready');
  });
});
