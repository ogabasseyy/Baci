// @vitest-environment jsdom
import { renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReceiptClaimPreview } from '@/lib/import-notifications/receipt-claim-preview';
import { useReceiptClaimRedemption } from './use-receipt-claim-redemption';

const mockPush = vi.fn();
const mockRouter = { push: mockPush };
const mockFetchWithCsrf = vi.fn();
const mockRememberToken = vi.fn();

vi.mock('next/navigation', () => ({
  useRouter: () => mockRouter,
}));

vi.mock('@/lib/api-client', () => ({
  fetchWithCsrf: (...args: unknown[]) => mockFetchWithCsrf(...args),
}));

vi.mock(
  '@/lib/import-notifications/receipt-claim-app-download-storage',
  () => ({
    rememberReceiptClaimAppDownloadToken: (...args: unknown[]) =>
      mockRememberToken(...args),
  })
);

const preview: ReceiptClaimPreview = {
  claimed: false,
  customerName: 'Ada',
  devices: ['iPhone 15'],
  documentKind: 'receipt',
  merchantName: 'Ogabassey',
};

describe('useReceiptClaimRedemption', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('redeems claim token and redirects when authenticated', async () => {
    mockFetchWithCsrf.mockResolvedValue({
      ok: true,
      json: async () => ({ success: true, redirectPath: '/receipts' }),
    });
    const onEmailMismatch = vi.fn();
    const onError = vi.fn();

    renderHook(() =>
      useReceiptClaimRedemption({
        authLoading: false,
        basePath: '/ogabassey',
        documentLabel: 'receipt',
        error: null,
        isAuthenticated: true,
        merchantLoading: false,
        onEmailMismatch,
        onError,
        preview,
        token: 'tok-123',
      })
    );

    await waitFor(() =>
      expect(mockPush).toHaveBeenCalledWith(
        '/ogabassey/receipts?receiptClaimed=1'
      )
    );
    expect(mockRememberToken).toHaveBeenCalledWith('tok-123');
    expect(onError).not.toHaveBeenCalled();
  });

  it('flags EMAIL_MISMATCH and reports API error when claim fails', async () => {
    mockFetchWithCsrf.mockResolvedValue({
      ok: false,
      json: async () => ({
        success: false,
        code: 'EMAIL_MISMATCH',
        error: 'Wrong account',
      }),
    });
    const onEmailMismatch = vi.fn();
    const onError = vi.fn();

    renderHook(() =>
      useReceiptClaimRedemption({
        authLoading: false,
        basePath: '',
        documentLabel: 'receipt',
        error: null,
        isAuthenticated: true,
        merchantLoading: false,
        onEmailMismatch,
        onError,
        preview,
        token: 'tok-456',
      })
    );

    await waitFor(() => expect(onError).toHaveBeenCalledWith('Wrong account'));
    expect(onEmailMismatch).toHaveBeenCalledTimes(1);
    expect(mockPush).not.toHaveBeenCalled();
  });

  it('does not redeem while unauthenticated or already claimed', () => {
    renderHook(() =>
      useReceiptClaimRedemption({
        authLoading: false,
        basePath: '',
        documentLabel: 'receipt',
        error: null,
        isAuthenticated: false,
        merchantLoading: false,
        onEmailMismatch: vi.fn(),
        onError: vi.fn(),
        preview: { ...preview, claimed: true },
        token: 'tok-789',
      })
    );

    expect(mockFetchWithCsrf).not.toHaveBeenCalled();
  });
});
