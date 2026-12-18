import type { QueryClient, QueryKey } from '@tanstack/react-query';
import { AuthenticatedFetchPreflightError } from '@/hooks/orders/authenticated-fetch';
import { PaidOrderAmendmentError } from '@/lib/paid-order-amendment-api';
import { asyncStorage } from '@/lib/storage';

const definitiveSettlementReplayConflicts = new Set([
  'already_amended',
  'amendment_fulfillment_open',
  'amendment_ineligible',
  'amendment_payment_open',
  'bank_evidence_conflict',
  'bank_evidence_required',
  'idempotency_conflict',
  'preview_stale',
  'refund_claim_open',
  'verified_funding_refund_review_required',
  'replacement_unavailable',
  'scenario_disabled',
  'staff_pos_receipt_used',
  'tender_evidence_required',
  'refund_evidence_required',
]);

export async function clearSavedSettlementAction(
  storageKey: string,
  unreadableKey: string,
  queryKey: QueryKey,
  queryClient: QueryClient
) {
  await asyncStorage.removeItem(storageKey);
  await asyncStorage.removeItem(unreadableKey);
  queryClient.setQueryData(queryKey, null);
}

export function isDefinitiveSettlementRejection(
  error: unknown,
  wasPending: boolean
) {
  if (error instanceof PaidOrderAmendmentError && error.status === 409) {
    return (
      error.code !== undefined &&
      definitiveSettlementReplayConflicts.has(error.code)
    );
  }
  if (wasPending) {
    return false;
  }
  return (
    error instanceof AuthenticatedFetchPreflightError ||
    (error instanceof PaidOrderAmendmentError &&
      error.status >= 400 &&
      error.status < 500 &&
      error.status !== 408)
  );
}

export async function markSettlementCleanupRecovery(
  unreadableKey: string,
  queryKey: QueryKey,
  queryClient: QueryClient,
  onRecoveryRequired: () => void
) {
  try {
    await asyncStorage.setItem(unreadableKey, '1');
  } catch {
    // Keep the in-memory lock even if storage cannot persist recovery.
  }
  queryClient.setQueryData(queryKey, { unreadable: true as const });
  onRecoveryRequired();
}

export async function reloadSettlementStatusAndClearSavedAction({
  refreshOrder,
  retryPendingRead,
  pendingReadError,
  unreadableSavedAction,
  storageKey,
  unreadableKey,
  queryKey,
  queryClient,
  clearUnreadableMessage,
}: {
  refreshOrder: () => Promise<boolean>;
  retryPendingRead: () => Promise<{ isError: boolean }>;
  pendingReadError: boolean;
  unreadableSavedAction: boolean;
  storageKey: string;
  unreadableKey: string;
  queryKey: QueryKey;
  queryClient: QueryClient;
  clearUnreadableMessage: () => void;
}) {
  if (!(await refreshOrder())) {
    return {
      message: 'Unable to refresh order status. Try again.',
      refreshed: false,
    };
  }
  if (pendingReadError && (await retryPendingRead()).isError) {
    return {
      message:
        'Unable to read the saved settlement request. Retry before continuing.',
      refreshed: true,
    };
  }
  if (unreadableSavedAction) {
    await clearSavedSettlementAction(
      storageKey,
      unreadableKey,
      queryKey,
      queryClient
    );
    clearUnreadableMessage();
  }
  return { message: 'Order status refreshed.', refreshed: true };
}
