import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderHook, waitFor } from '@testing-library/react';
import type { PropsWithChildren } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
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

describe('useGiglSavedDeliveryAddress background refresh', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    db.from.mockReturnValue(db);
    db.select.mockReturnValue(db);
    db.eq.mockReturnValue(db);
    db.is.mockReturnValue(db);
    db.maybeSingle.mockResolvedValue({ data: null, error: null });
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
