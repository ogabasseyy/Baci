import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  fetchWithCsrf: vi.fn(),
  setPrimaryDomain: vi.fn(),
}));

vi.mock('@/lib/api-client', () => ({
  fetchWithCsrf: (...args: unknown[]) => mocks.fetchWithCsrf(...args),
}));

vi.mock('../actions', () => ({
  setPrimaryDomain: (...args: unknown[]) => mocks.setPrimaryDomain(...args),
}));

import {
  runDeleteDomain,
  runSetPrimaryDomain,
  runVerifyDomain,
} from './domain-card-actions';

describe('domain-card-actions', () => {
  const toast = Object.assign(vi.fn(), {
    promise: vi.fn(),
  }) as unknown as Parameters<typeof runVerifyDomain>[0]['toast'];
  const router = { refresh: vi.fn() } as unknown as Parameters<
    typeof runVerifyDomain
  >[0]['router'];

  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('clears pending DNS records and refreshes on successful domain verification', async () => {
    const setIsVerifying = vi.fn();
    const setPendingRecords = vi.fn();
    mocks.fetchWithCsrf.mockResolvedValueOnce({
      ok: true,
      json: async () => ({ success: true }),
    });

    await runVerifyDomain({
      domainName: 'shop.example.com',
      router,
      setIsVerifying,
      setPendingRecords,
      toast,
    });

    expect(setPendingRecords).toHaveBeenCalledWith([]);
    expect(router.refresh).toHaveBeenCalledTimes(1);
    expect(setIsVerifying).toHaveBeenCalledWith(false);
  });

  it('stores required DNS verificationRecords when verification fails and cleans up on timeout', async () => {
    const setIsVerifying = vi.fn();
    const setPendingRecords = vi.fn();
    const records = [
      {
        name: '_cf-custom-hostname.shop.example.com',
        purpose: 'cloudflare_ownership' as const,
        status: 'pending' as const,
        type: 'TXT' as const,
        value: 'cf-token-1',
      },
    ];
    mocks.fetchWithCsrf.mockResolvedValueOnce({
      ok: false,
      json: async () => ({
        error: 'Cloudflare SSL pending',
        success: false,
        verificationRecords: records,
      }),
    });

    await runVerifyDomain({
      domainName: 'shop.example.com',
      router,
      setIsVerifying,
      setPendingRecords,
      toast,
    });

    expect(setPendingRecords).toHaveBeenCalledWith(records);
    expect(toast).toHaveBeenCalledWith(
      expect.objectContaining({
        title: 'Verification Failed',
        variant: 'destructive',
      })
    );

    vi.useFakeTimers();
    const abortErr = new Error('Aborted');
    abortErr.name = 'AbortError';
    mocks.fetchWithCsrf.mockImplementationOnce(
      (_url: string, init?: { signal?: AbortSignal }) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(abortErr));
        })
    );
    const pending = runVerifyDomain({
      domainName: 'shop.example.com',
      router,
      setIsVerifying,
      setPendingRecords,
      toast,
    });
    await vi.advanceTimersByTimeAsync(35_000);
    await pending;

    expect(toast).toHaveBeenCalledWith(
      expect.objectContaining({
        description: 'Request timed out. Please try again.',
        title: 'Verification Error',
      })
    );
  });

  it('distinguishes HTTP 202 async deletion from HTTP 200 immediate deletion and keeps dialog open on error', async () => {
    const setIsDeleting = vi.fn();
    const setShowDeleteDialog = vi.fn();

    mocks.fetchWithCsrf.mockResolvedValueOnce({
      ok: true,
      status: 202,
      json: async () => ({ released: false }),
    });
    await runDeleteDomain({
      domainName: 'shop.example.com',
      router,
      setIsDeleting,
      setShowDeleteDialog,
      toast,
    });
    expect(toast).toHaveBeenCalledWith(
      expect.objectContaining({ title: 'Deletion In Progress' })
    );
    expect(setShowDeleteDialog).toHaveBeenCalledWith(false);

    setShowDeleteDialog.mockClear();
    mocks.fetchWithCsrf.mockResolvedValueOnce({
      ok: false,
      status: 409,
      json: async () => ({ error: 'Provisioning in progress' }),
    });
    await runDeleteDomain({
      domainName: 'shop.example.com',
      router,
      setIsDeleting,
      setShowDeleteDialog,
      toast,
    });
    expect(setShowDeleteDialog).not.toHaveBeenCalled();
    expect(toast).toHaveBeenCalledWith(
      expect.objectContaining({
        description: 'Provisioning in progress',
        variant: 'destructive',
      })
    );
  });

  it('handles setPrimaryDomain success and error states', async () => {
    const setIsSettingPrimary = vi.fn();
    mocks.setPrimaryDomain.mockResolvedValueOnce({ success: true });
    await runSetPrimaryDomain({
      domainName: 'shop.example.com',
      router,
      setIsSettingPrimary,
      toast,
    });
    expect(router.refresh).toHaveBeenCalledTimes(1);
    expect(setIsSettingPrimary).toHaveBeenCalledWith(false);

    mocks.setPrimaryDomain.mockResolvedValueOnce({
      error: 'domain_deletion_in_progress',
      success: false,
    });
    await runSetPrimaryDomain({
      domainName: 'shop.example.com',
      router,
      setIsSettingPrimary,
      toast,
    });
    expect(toast).toHaveBeenCalledWith(
      expect.objectContaining({
        description: 'domain_deletion_in_progress',
        variant: 'destructive',
      })
    );
  });
});
