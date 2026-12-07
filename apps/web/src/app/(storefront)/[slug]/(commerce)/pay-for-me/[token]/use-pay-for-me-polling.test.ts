// @vitest-environment jsdom
import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PayForMeRequestPayload } from '@/lib/payments/pay-for-me-request';
import { usePayForMePolling } from './use-pay-for-me-polling';

const sampleData = {
  token: 'pfm_0123456789abcdef0123456789abcdef',
  currency: 'NGN',
  is_paid: false,
  is_cancelled: false,
  is_expired: false,
  merchant: { slug: 'ogabassey' },
  capabilities: {},
} as unknown as PayForMeRequestPayload;

describe('usePayForMePolling', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('calls onVerificationFailed when verify returns failed status', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({ status: 'failed' }),
      })
    );
    const onVerificationFailed = vi.fn();

    renderHook(() =>
      usePayForMePolling({
        data: sampleData,
        initialReference: 'REF-1',
        verifyingStatus: 'verifying',
        activeDva: null,
        activeCrypto: null,
        onRefresh: vi.fn(),
        onVerificationFailed,
      })
    );

    await waitFor(() => {
      expect(onVerificationFailed).toHaveBeenCalledWith(
        expect.stringMatching(/did not go through/i)
      );
    });
  });

  it('calls onRefresh when activeDva triggers polling', async () => {
    vi.useFakeTimers();
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({ ...sampleData, is_paid: true }),
      })
    );
    const onRefresh = vi.fn();

    renderHook(() =>
      usePayForMePolling({
        data: sampleData,
        initialReference: null,
        verifyingStatus: 'idle',
        activeDva: {
          bank_name: 'Wema Bank',
          account_number: '1234567890',
          account_name: 'Ogabassey',
        },
        activeCrypto: null,
        onRefresh,
        onVerificationFailed: vi.fn(),
      })
    );

    await act(async () => {
      await vi.advanceTimersByTimeAsync(5000);
    });

    expect(onRefresh).toHaveBeenCalledWith(
      expect.objectContaining({ is_paid: true })
    );
  });

  it('does not declare payment complete while verify is pending inventory confirmation', async () => {
    vi.useFakeTimers();
    let verifyCalls = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation((url: string) => {
        if (url.includes('/verify')) {
          verifyCalls += 1;
          return Promise.resolve({
            ok: true,
            json: async () =>
              verifyCalls === 1
                ? { success: false, status: 'pending' }
                : { success: true, status: 'success' },
          });
        }
        return Promise.resolve({
          ok: true,
          json: async () => ({
            ...sampleData,
            is_paid: true,
            payment_status: 'paid',
          }),
        });
      })
    );
    const onRefresh = vi.fn();

    renderHook(() =>
      usePayForMePolling({
        data: sampleData,
        initialReference: 'REF-SERIALIZED',
        verifyingStatus: 'verifying',
        activeDva: null,
        activeCrypto: null,
        onRefresh,
        onVerificationFailed: vi.fn(),
      })
    );

    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(onRefresh).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({ is_paid: false, payment_status: 'pending' })
    );

    await act(async () => {
      await vi.advanceTimersByTimeAsync(5000);
    });

    expect(onRefresh).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({ is_paid: true, payment_status: 'paid' })
    );
  });

  it('continues verifying an existing reference even after the share link has expired', async () => {
    vi.useFakeTimers();
    const fetchMock = vi.fn().mockImplementation((url: string) => {
      if (url.includes('/verify')) {
        return Promise.resolve({
          ok: true,
          json: async () => ({ success: true, status: 'success' }),
        });
      }
      return Promise.resolve({
        ok: true,
        json: async () => ({
          ...sampleData,
          is_expired: true,
          is_paid: true,
          payment_status: 'paid',
        }),
      });
    });
    vi.stubGlobal('fetch', fetchMock);
    const onRefresh = vi.fn();

    renderHook(() =>
      usePayForMePolling({
        data: { ...sampleData, is_expired: true },
        initialReference: 'REF-POST-EXPIRY',
        verifyingStatus: 'verifying',
        activeDva: null,
        activeCrypto: null,
        onRefresh,
        onVerificationFailed: vi.fn(),
      })
    );

    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(fetchMock).toHaveBeenCalledWith(
      expect.stringContaining('/verify?reference=REF-POST-EXPIRY')
    );
    expect(onRefresh).toHaveBeenCalledWith(
      expect.objectContaining({ is_paid: true, payment_status: 'paid' })
    );
  });

  it('continues polling when a submitted BNPL checkout is bnpl_pending after the share link expires', async () => {
    vi.useFakeTimers();
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({
          ...sampleData,
          is_expired: true,
          is_paid: true,
          payment_status: 'paid',
        }),
      })
    );
    const onRefresh = vi.fn();

    renderHook(() =>
      usePayForMePolling({
        data: {
          ...sampleData,
          is_expired: true,
          payment_status: 'bnpl_pending',
        },
        initialReference: null,
        verifyingStatus: 'idle',
        activeDva: null,
        activeCrypto: null,
        onRefresh,
        onVerificationFailed: vi.fn(),
      })
    );

    await act(async () => {
      await vi.advanceTimersByTimeAsync(5000);
    });

    expect(onRefresh).toHaveBeenCalledWith(
      expect.objectContaining({ is_paid: true, payment_status: 'paid' })
    );
  });

  it('continues polling when an already-issued DVA transfer remains active after link expiry', async () => {
    vi.useFakeTimers();
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({
          ...sampleData,
          is_expired: true,
          is_paid: true,
          payment_status: 'paid',
        }),
      })
    );
    const onRefresh = vi.fn();

    renderHook(() =>
      usePayForMePolling({
        data: { ...sampleData, is_expired: true },
        initialReference: null,
        verifyingStatus: 'idle',
        activeDva: {
          bank_name: 'Wema Bank',
          account_number: '9911223344',
          account_name: 'Ogabassey',
        },
        activeCrypto: null,
        onRefresh,
        onVerificationFailed: vi.fn(),
      })
    );

    await act(async () => {
      await vi.advanceTimersByTimeAsync(5000);
    });

    expect(onRefresh).toHaveBeenCalledWith(
      expect.objectContaining({ is_paid: true, payment_status: 'paid' })
    );
  });
});
