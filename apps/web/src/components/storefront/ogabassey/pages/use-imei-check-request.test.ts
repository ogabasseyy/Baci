import type { ImeiDeviceCategory, ImeiReport } from '@baci/shared/imei';
import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { pendingImeiStorageKey } from './imei-pending-storage';
import { useImeiCheckRequest } from './use-imei-check-request';

const mocks = vi.hoisted(() => ({
  check: vi.fn(),
  poll: vi.fn(),
  customerId: 'hook-customer',
}));
vi.mock('./imei-checker-request', () => ({
  performImeiCheck: mocks.check,
  pollImeiCheck: mocks.poll,
}));
vi.mock('@/contexts/customer-auth-context', () => ({
  useOptionalCustomerAuth: () => ({ customer: { id: mocks.customerId } }),
}));

const lookupId = '11111111-1111-4111-8111-111111111111';
const report = {
  imei: '354442067957452',
  device: 'iPhone',
  blacklistStatus: 'Unknown',
};
/** A complete completed-report row, as the history list returns it. */
const historyReport = (device: ImeiDeviceCategory | null): ImeiReport => ({
  lookupId,
  createdAt: '2026-10-31T00:00:00Z',
  tier: 'simLock',
  device,
  result: {
    imei: report.imei,
    device: report.device,
    modelNumber: '',
    status: 'Unknown',
    icloud: 'Unknown',
    icloudLock: 'Unknown',
    simLock: 'Unlocked',
    blacklistStatus: report.blacklistStatus,
    carrier: 'Unknown',
    deviceImage: '',
    score: 50,
    deviceType: 'apple',
    verdict: 'Not checked',
    verdictType: 'caution',
  },
});
const key = () =>
  pendingImeiStorageKey(window.location.host, 'hook-customer', 'ogabassey');
const outcome = {
  result: null,
  lookupId: null,
  error: null,
  keepRequestIdentity: false,
  needsSignIn: false,
  needsWalletFunding: false,
  pending: null,
};

describe('useImeiCheckRequest', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });
  beforeEach(() => {
    localStorage.clear();
    mocks.check.mockReset();
    mocks.poll
      .mockReset()
      .mockResolvedValue({ kind: 'complete', lookupId, result: report });
  });

  it('finishes an accepted paid check in memory when saving recovery data throws', async () => {
    let finishPoll:
      | ((value: {
          kind: 'complete';
          lookupId: string;
          result: typeof report;
        }) => void)
      | undefined;
    mocks.poll.mockImplementation(
      () =>
        new Promise((resolve) => {
          finishPoll = resolve;
        })
    );
    mocks.check.mockResolvedValue({
      ...outcome,
      pending: { lookupId, pollAfterMs: 0 },
      keepRequestIdentity: true,
    });
    const { result } = renderHook(() => useImeiCheckRequest('ogabassey'));
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('quota', 'QuotaExceededError');
    });
    await act(async () => {
      await expect(
        result.current.runCheck('simLock', report.imei, 'smartphone')
      ).resolves.toBeUndefined();
    });
    expect(result.current.isLoading).toBe(false);
    expect(result.current.pendingLookup.pending).not.toBeNull();
    expect(result.current.pendingLookup.canResume).toBe(false);
    await act(async () => {
      await result.current.runCheck('simLock', report.imei, 'smartphone');
    });
    expect(mocks.check).toHaveBeenCalledOnce();
    await waitFor(() =>
      expect(mocks.poll).toHaveBeenCalledWith(lookupId, 'ogabassey')
    );
    await act(async () => {
      finishPoll?.({ kind: 'complete', lookupId, result: report });
    });
    await waitFor(() => expect(result.current.result).toEqual(report));
    expect(mocks.check).toHaveBeenCalledOnce();
    expect(mocks.poll).toHaveBeenCalledWith(lookupId, 'ogabassey');
  });

  it('releases the latch after an unexpected rejection and retries explicitly with the same identity', async () => {
    mocks.check.mockResolvedValue({ ...outcome, result: report, lookupId });
    const { result } = renderHook(() => useImeiCheckRequest('ogabassey'));
    await act(async () => {
      await result.current.runCheck('simLock', report.imei, 'smartphone');
    });
    mocks.check.mockRejectedValueOnce(new Error('unexpected'));
    await act(async () => {
      await expect(
        result.current.runCheck('blacklist', report.imei, 'smartphone', true)
      ).resolves.toBeUndefined();
    });
    expect(result.current.isLoading).toBe(false);
    expect(result.current.error).toMatch(/network error/i);
    expect(result.current.result).toEqual(report);
    await act(async () => {
      await result.current.runCheck(
        'blacklist',
        report.imei,
        'smartphone',
        true
      );
    });
    expect(mocks.check).toHaveBeenCalledTimes(3);
    expect(mocks.check.mock.calls[2][3]).toBe(mocks.check.mock.calls[1][3]);
  });

  it.each([
    ['simLock', undefined, 'smartphone'],
    ['appleBasic', 'smartphone', 'smartphone'],
    ['appleBasic', 'tablet', 'tablet'],
    ['appleBasic', undefined, null],
  ])('restores %s report device %s as %s without another purchase', async (tier, device, expected) => {
    localStorage.setItem(
      key(),
      JSON.stringify({
        createdAt: new Date().toISOString(),
        lookupId,
        tier,
        device,
      })
    );
    const { result } = renderHook(() => useImeiCheckRequest('ogabassey'));
    await waitFor(() => expect(result.current.result).toEqual(report));
    expect(result.current.resultDevice).toBe(expected);
    expect(result.current.resultLookupId).toBe(lookupId);
    expect(mocks.check).not.toHaveBeenCalled();
  });

  it('persists the selected device before resuming a multi-device tier', async () => {
    mocks.check.mockResolvedValue({
      ...outcome,
      pending: { lookupId, pollAfterMs: 60_000 },
      keepRequestIdentity: true,
    });
    const first = renderHook(() => useImeiCheckRequest('ogabassey'));
    await act(async () => {
      await first.result.current.runCheck('appleBasic', report.imei, 'tablet');
    });
    expect(JSON.parse(localStorage.getItem(key()) ?? '{}')).toMatchObject({
      device: 'tablet',
      tier: 'appleBasic',
    });
    first.unmount();
    const restored = renderHook(() => useImeiCheckRequest('ogabassey'));
    await waitFor(() =>
      expect(restored.result.current.resultDevice).toBe('tablet')
    );
    expect(mocks.check).toHaveBeenCalledOnce();
  });

  it('exposes wallet errors while preserving the original report for a follow-up', async () => {
    mocks.check.mockResolvedValue({ ...outcome, result: report, lookupId });
    const { result } = renderHook(() => useImeiCheckRequest('ogabassey'));
    await act(async () => {
      await result.current.runCheck('simLock', report.imei, 'smartphone');
    });
    mocks.check.mockResolvedValue({
      ...outcome,
      error: 'Insufficient wallet balance',
      needsWalletFunding: true,
    });
    await act(async () => {
      await result.current.runCheck(
        'blacklist',
        report.imei,
        'smartphone',
        true
      );
    });
    expect(result.current.result).toEqual(report);
    expect(result.current.resultTier?.name).toBe('iPhone SIM Lock Check');
    expect(result.current.error).toBe('Insufficient wallet balance');
    expect(result.current.needsWalletFunding).toBe(true);
    expect(result.current.isLoading).toBe(false);
  });
  it('bugfix: a reopened legacy null-device report on a phone-only tier keeps the smartphone device', () => {
    const { result } = renderHook(() => useImeiCheckRequest('ogabassey'));
    act(() => {
      result.current.openReport(historyReport(null), 'ogabassey:hook-customer:');
    });
    expect(result.current.resultDevice).toBe('smartphone');
    expect(mocks.check).not.toHaveBeenCalled();
  });
  it('does not show a report listed for a different signed-in account', () => {
    const { result } = renderHook(() => useImeiCheckRequest('ogabassey'));
    act(() => {
      result.current.openReport(
        historyReport('smartphone'),
        'ogabassey:another-customer:'
      );
    });
    expect(result.current.result).toBeNull();
  });
  it('hides a shown report device, lookup and tier once the account changes', () => {
    const { result, rerender } = renderHook(() =>
      useImeiCheckRequest('ogabassey')
    );
    act(() => {
      result.current.openReport(
        historyReport('smartphone'),
        'ogabassey:hook-customer:'
      );
    });
    expect(result.current.resultDevice).toBe('smartphone');
    mocks.customerId = 'another-customer';
    try {
      rerender();
      expect(result.current.result).toBeNull();
      expect(result.current.resultDevice).toBeNull();
      expect(result.current.resultLookupId).toBeNull();
      expect(result.current.resultTier).toBeNull();
    } finally {
      mocks.customerId = 'hook-customer';
    }
  });
  it('starts a new paid identity when the same check is retried by another account', async () => {
    mocks.check.mockResolvedValue({
      ...outcome,
      error: 'Network error',
      keepRequestIdentity: true,
    });
    const { result, rerender } = renderHook(() =>
      useImeiCheckRequest('ogabassey')
    );
    await act(async () => {
      await result.current.runCheck('blacklist', report.imei, 'smartphone');
    });
    mocks.customerId = 'another-customer';
    try {
      rerender();
      await act(async () => {
        await result.current.runCheck('blacklist', report.imei, 'smartphone');
      });
      expect(mocks.check).toHaveBeenCalledTimes(2);
      expect(mocks.check.mock.calls[1][3]).not.toBe(
        mocks.check.mock.calls[0][3]
      );
    } finally {
      mocks.customerId = 'hook-customer';
    }
  });
});
