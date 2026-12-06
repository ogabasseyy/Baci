import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderHook, waitFor } from '@testing-library/react';
import type { PropsWithChildren } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { applySelectedPlace } from '@/lib/order-gigl-address-draft';
import { useGiglSavedDeliveryAddress } from './useGiglSavedDeliveryAddress';

const db = vi.hoisted(() => ({
  from: vi.fn(),
  select: vi.fn(),
  eq: vi.fn(),
  is: vi.fn(),
  maybeSingle: vi.fn(),
}));

vi.mock('@/lib/supabase', () => ({ supabase: { from: db.from } }));

const params = {
  enabled: true,
  customerId: 'customer-1',
  merchantId: 'merchant-1',
  userId: 'user-1',
};

function renderAddressHook(input = params) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  function Wrapper({ children }: PropsWithChildren) {
    return (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    );
  }
  return renderHook(() => useGiglSavedDeliveryAddress(input), {
    wrapper: Wrapper,
  });
}

describe('useGiglSavedDeliveryAddress', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    db.from.mockReturnValue(db);
    db.select.mockReturnValue(db);
    db.eq.mockReturnValue(db);
    db.is.mockReturnValue(db);
    db.maybeSingle.mockResolvedValue({ data: null, error: null });
  });

  it('loads only the linked merchant customer and returns their default address', async () => {
    db.maybeSingle.mockResolvedValueOnce({
      data: {
        saved_addresses: [
          { is_default: true, address: 'Incomplete default', city: 'Ikeja' },
          {
            is_default: false,
            address: 'Other Road',
            city: 'Ikeja',
            state: 'Lagos',
          },
          {
            is_default: true,
            address: 'Example Road',
            city: ' Port Harcourt ',
            state: ' Rivers ',
            country: 'Nigeria',
            full_name: ' Delivery Contact ',
            phone: '<0801 234 5678>',
          },
        ],
      },
      error: null,
    });

    const { result } = renderAddressHook();

    await waitFor(() =>
      expect(result.current.address).toEqual({
        address: 'Example Road',
        city: 'Port Harcourt',
        state: 'Rivers',
        country: 'Nigeria',
        countryCode: 'NG',
        name: 'Delivery Contact',
        phone: '0801 234 5678',
      })
    );
    expect(db.select).toHaveBeenCalledWith('saved_addresses');
    expect(result.current.countryNeedsReview).toBe(false);
    expect(db.eq.mock.calls).toEqual([
      ['merchant_id', 'merchant-1'],
      ['id', 'customer-1'],
    ]);
    expect(db.is).toHaveBeenCalledWith('deleted_at', null);
  });

  it('leaves manual entry available for a saved address in a different country', async () => {
    db.maybeSingle.mockResolvedValueOnce({
      data: {
        saved_addresses: [
          {
            is_default: true,
            address: 'Example Road',
            city: 'London',
            state: 'London',
            country: 'United Kingdom',
            country_code: 'GB',
          },
        ],
      },
      error: null,
    });

    const { result } = renderAddressHook();
    await waitFor(() => expect(result.current.address).toBeNull());
  });

  it.each([
    {
      state: 'Rivers state',
      country: null,
      country_code: null,
      accepted: true,
    },
    { state: 'FCT - Abuja', country: null, country_code: null, accepted: true },
    { state: 'NG-LA', country: null, country_code: null, accepted: true },
    { state: 'LA', country: null, country_code: null, accepted: false },
    {
      state: 'Greater London',
      country: null,
      country_code: null,
      accepted: false,
    },
    {
      state: 'Rivers',
      country: 'United Kingdom',
      country_code: 'NG',
      accepted: false,
    },
  ])('checks saved address country evidence for $state and $country', async ({
    accepted,
    ...location
  }) => {
    db.maybeSingle.mockResolvedValueOnce({
      data: {
        saved_addresses: [
          { address: 'Example Road', city: 'Test city', ...location },
        ],
      },
      error: null,
    });

    const { result } = renderAddressHook();
    await waitFor(() =>
      expect(result.current.address).toEqual(
        accepted
          ? {
              address: 'Example Road',
              city: 'Test city',
              state: location.state,
              country: 'Nigeria',
              countryCode: 'NG',
            }
          : null
      )
    );
    expect(result.current.countryNeedsReview).toBe(accepted);
  });

  it('clears stale foreign draft country when reusing an accepted countryless Nigerian address', async () => {
    db.maybeSingle.mockResolvedValueOnce({
      data: {
        saved_addresses: [
          {
            address: 'Example Road',
            city: 'Ikeja',
            state: 'Lagos',
            country: null,
            country_code: null,
          },
        ],
      },
      error: null,
    });
    const { result } = renderAddressHook();
    await waitFor(() => expect(result.current.address).toBeTruthy());
    const savedPlace = result.current.address;
    if (!savedPlace) throw new Error('Expected saved address');
    const nextDraft = applySelectedPlace(
      {
        address: '10 Downing St',
        city: 'London',
        state: 'England',
        country: 'United Kingdom',
        countryCode: 'GB',
      },
      savedPlace
    );
    expect(nextDraft).toMatchObject({
      address: 'Example Road',
      city: 'Ikeja',
      state: 'Lagos',
      country: 'Nigeria',
      countryCode: 'NG',
    });
  });

  it('keeps a countryless address available for review when only its postcode matches', async () => {
    db.maybeSingle.mockResolvedValueOnce({
      data: {
        saved_addresses: [
          {
            address: 'Example Road',
            city: 'Ikeja',
            state: 'Lagos',
            postal_code: '012345',
          },
        ],
      },
      error: null,
    });
    const { result } = renderAddressHook();
    await waitFor(() => expect(result.current.address).toBeTruthy());
    expect(result.current.countryNeedsReview).toBe(true);
  });

  it('skips customer lookup when the order is outside the recovery flow', () => {
    const { result } = renderAddressHook({ ...params, enabled: false });
    expect(result.current).toEqual({
      address: undefined,
      countryNeedsReview: false,
      hasError: false,
      isLoading: false,
    });
    expect(db.from).not.toHaveBeenCalled();
  });

  it('distinguishes a lookup error from a customer without saved addresses', async () => {
    db.maybeSingle.mockResolvedValueOnce({
      data: null,
      error: new Error('Unavailable'),
    });
    const { result } = renderAddressHook();
    await waitFor(() => expect(result.current.hasError).toBe(true));
    expect(result.current.address).toBeUndefined();
  });

  it('withholds stale cached saved address until background refresh settles', async () => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    function Wrapper({ children }: PropsWithChildren) {
      return (
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
      );
    }

    db.maybeSingle.mockResolvedValueOnce({
      data: {
        saved_addresses: [
          {
            is_default: true,
            address: 'Old Saved Road',
            city: 'Ikeja',
            state: 'Lagos',
            country: 'Nigeria',
            country_code: 'NG',
          },
        ],
      },
      error: null,
    });

    const { result, rerender } = renderHook(
      ({ enabled }: { enabled: boolean }) =>
        useGiglSavedDeliveryAddress({ ...params, enabled }),
      { initialProps: { enabled: true }, wrapper: Wrapper }
    );
    await waitFor(() =>
      expect(result.current.address?.address).toBe('Old Saved Road')
    );

    rerender({ enabled: false });
    let resolveRefresh!: (value: unknown) => void;
    db.maybeSingle.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveRefresh = resolve;
        })
    );

    rerender({ enabled: true });
    expect(result.current.isLoading).toBe(true);
    expect(result.current.address).toBeUndefined();

    resolveRefresh({
      data: {
        saved_addresses: [
          {
            is_default: true,
            address: 'Updated Saved Road',
            city: 'Ikeja',
            state: 'Lagos',
            country: 'Nigeria',
            country_code: 'NG',
          },
        ],
      },
      error: null,
    });
    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(result.current.address?.address).toBe('Updated Saved Road');
  });
});
