// @vitest-environment jsdom
import { renderHook, waitFor } from '@testing-library/react';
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

    await waitFor(() => {
      expect(onRefresh).toHaveBeenCalledWith(
        expect.objectContaining({ is_paid: true })
      );
    });
  });
});
