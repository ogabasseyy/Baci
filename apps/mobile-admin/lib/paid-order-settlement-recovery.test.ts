import { QueryClient } from '@tanstack/react-query';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthenticatedFetchPreflightError } from '@/hooks/orders/authenticated-fetch';
import { PaidOrderAmendmentError } from './paid-order-amendment-api';
import {
  clearSavedSettlementAction,
  isDefinitiveSettlementRejection,
  markSettlementCleanupRecovery,
  reloadSettlementStatusAndClearSavedAction,
} from './paid-order-settlement-recovery';

const storage = vi.hoisted(() => ({
  removeItem: vi.fn(),
  setItem: vi.fn(),
}));

vi.mock('@/lib/storage', () => ({
  asyncStorage: storage,
}));

vi.mock('@/lib/paid-order-amendment-api', () => ({
  PaidOrderAmendmentError: class extends Error {
    constructor(
      message: string,
      readonly status: number,
      readonly code?: string
    ) {
      super(message);
    }
  },
}));

vi.mock('@/hooks/orders/authenticated-fetch', () => ({
  AuthenticatedFetchPreflightError: class extends Error {},
}));

const storageKey = 'settlement-action';
const unreadableKey = 'settlement-action:unreadable';
const queryKey = ['verified-amendment-operation', 'order-1'];

function queryClient() {
  return new QueryClient();
}

beforeEach(() => {
  vi.resetAllMocks();
  storage.removeItem.mockResolvedValue(undefined);
  storage.setItem.mockResolvedValue(undefined);
});

describe('paid-order settlement recovery utilities', () => {
  it('clears both saved keys before removing the cached action', async () => {
    const client = queryClient();
    client.setQueryData(queryKey, { action: 'claim_offline_disbursement' });

    await clearSavedSettlementAction(
      storageKey,
      unreadableKey,
      queryKey,
      client
    );

    expect(storage.removeItem.mock.calls).toEqual([
      [storageKey],
      [unreadableKey],
    ]);
    expect(client.getQueryData(queryKey)).toBeNull();
  });

  it('preserves the cached action if removal of the saved action fails', async () => {
    const client = queryClient();
    const action = { action: 'claim_offline_disbursement' };
    client.setQueryData(queryKey, action);
    storage.removeItem.mockRejectedValueOnce(new Error('storage unavailable'));

    await expect(
      clearSavedSettlementAction(storageKey, unreadableKey, queryKey, client)
    ).rejects.toThrow('storage unavailable');

    expect(storage.removeItem).toHaveBeenCalledTimes(1);
    expect(client.getQueryData(queryKey)).toEqual(action);
  });

  it('preserves the cached action if removal of the unreadable marker fails', async () => {
    const client = queryClient();
    const action = { action: 'claim_offline_disbursement' };
    client.setQueryData(queryKey, action);
    storage.removeItem
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new Error('marker unavailable'));

    await expect(
      clearSavedSettlementAction(storageKey, unreadableKey, queryKey, client)
    ).rejects.toThrow('marker unavailable');

    expect(storage.removeItem.mock.calls).toEqual([
      [storageKey],
      [unreadableKey],
    ]);
    expect(client.getQueryData(queryKey)).toEqual(action);
  });

  it('clears first-attempt client rejections and only allowlisted replay conflicts', () => {
    const staleEvidence = new PaidOrderAmendmentError(
      'Evidence changed',
      409,
      'bank_evidence_required'
    );
    const transientConflict = new PaidOrderAmendmentError(
      'Refund claim is open',
      409,
      'refund_claim_open'
    );
    const busy = new PaidOrderAmendmentError('Busy', 409, 'amendment_busy');
    const refundEvidenceRequired = new PaidOrderAmendmentError(
      'Refund evidence is no longer available',
      409,
      'refund_evidence_required'
    );
    const cancellationAlreadyHeld = new PaidOrderAmendmentError(
      'Verified funding requires refund review',
      409,
      'verified_funding_refund_review_required'
    );

    expect(isDefinitiveSettlementRejection(staleEvidence, false)).toBe(true);
    expect(isDefinitiveSettlementRejection(staleEvidence, true)).toBe(true);
    expect(isDefinitiveSettlementRejection(transientConflict, false)).toBe(
      true
    );
    expect(isDefinitiveSettlementRejection(transientConflict, true)).toBe(true);
    expect(isDefinitiveSettlementRejection(busy, true)).toBe(false);
    expect(isDefinitiveSettlementRejection(refundEvidenceRequired, true)).toBe(
      true
    );
    expect(isDefinitiveSettlementRejection(cancellationAlreadyHeld, true)).toBe(
      true
    );
    expect(
      isDefinitiveSettlementRejection(cancellationAlreadyHeld, false)
    ).toBe(true);
    expect(
      isDefinitiveSettlementRejection(
        new PaidOrderAmendmentError('Invalid action', 400, 'invalid_action'),
        false
      )
    ).toBe(true);
    expect(
      isDefinitiveSettlementRejection(
        new PaidOrderAmendmentError('Timed out', 408, 'request_timeout'),
        false
      )
    ).toBe(false);
    expect(
      isDefinitiveSettlementRejection(
        new AuthenticatedFetchPreflightError('Not authenticated'),
        false
      )
    ).toBe(true);
    expect(
      isDefinitiveSettlementRejection(
        new PaidOrderAmendmentError('Server error', 500, 'server_error'),
        false
      )
    ).toBe(false);
  });

  it('keeps the in-memory recovery lock if writing its marker fails', async () => {
    const client = queryClient();
    const onRecoveryRequired = vi.fn();
    storage.setItem.mockRejectedValueOnce(new Error('storage unavailable'));

    await markSettlementCleanupRecovery(
      unreadableKey,
      queryKey,
      client,
      onRecoveryRequired
    );

    expect(client.getQueryData(queryKey)).toEqual({ unreadable: true });
    expect(onRecoveryRequired).toHaveBeenCalledOnce();
  });

  it('persists the recovery marker and notifies the caller when storage works', async () => {
    const client = queryClient();
    const onRecoveryRequired = vi.fn();

    await markSettlementCleanupRecovery(
      unreadableKey,
      queryKey,
      client,
      onRecoveryRequired
    );

    expect(storage.setItem).toHaveBeenCalledWith(unreadableKey, '1');
    expect(client.getQueryData(queryKey)).toEqual({ unreadable: true });
    expect(onRecoveryRequired).toHaveBeenCalledOnce();
  });

  it('does not clear saved data when refreshing order status fails', async () => {
    const client = queryClient();
    const result = await reloadSettlementStatusAndClearSavedAction({
      refreshOrder: vi.fn().mockResolvedValue(false),
      retryPendingRead: vi.fn(),
      pendingReadError: false,
      unreadableSavedAction: true,
      storageKey,
      unreadableKey,
      queryKey,
      queryClient: client,
      clearUnreadableMessage: vi.fn(),
    });

    expect(result).toEqual({
      message: 'Unable to refresh order status. Try again.',
      refreshed: false,
    });
    expect(storage.removeItem).not.toHaveBeenCalled();
  });

  it('keeps unreadable data when retrying its storage read still fails', async () => {
    const client = queryClient();
    const retryPendingRead = vi.fn().mockResolvedValue({ isError: true });
    const result = await reloadSettlementStatusAndClearSavedAction({
      refreshOrder: vi.fn().mockResolvedValue(true),
      retryPendingRead,
      pendingReadError: true,
      unreadableSavedAction: true,
      storageKey,
      unreadableKey,
      queryKey,
      queryClient: client,
      clearUnreadableMessage: vi.fn(),
    });

    expect(result.refreshed).toBe(true);
    expect(result.message).toMatch(/retry before continuing/i);
    expect(retryPendingRead).toHaveBeenCalledOnce();
    expect(storage.removeItem).not.toHaveBeenCalled();
  });

  it('clears unreadable data only after refreshing and retrying storage', async () => {
    const client = queryClient();
    const clearUnreadableMessage = vi.fn();
    const result = await reloadSettlementStatusAndClearSavedAction({
      refreshOrder: vi.fn().mockResolvedValue(true),
      retryPendingRead: vi.fn().mockResolvedValue({ isError: false }),
      pendingReadError: true,
      unreadableSavedAction: true,
      storageKey,
      unreadableKey,
      queryKey,
      queryClient: client,
      clearUnreadableMessage,
    });

    expect(result).toEqual({
      message: 'Order status refreshed.',
      refreshed: true,
    });
    expect(storage.removeItem.mock.calls).toEqual([
      [storageKey],
      [unreadableKey],
    ]);
    expect(clearUnreadableMessage).toHaveBeenCalledOnce();
    expect(client.getQueryData(queryKey)).toBeNull();
  });
});
