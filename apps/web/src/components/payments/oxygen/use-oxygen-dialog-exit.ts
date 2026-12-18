'use client';
import { useState } from 'react';
import { useMerchantSafe } from '@/hooks/use-merchant-client';

export function useOxygenDialogExit({
  orderId,
  merchantSlug,
  allowChooseAnotherPaymentMethod,
  onChooseAnotherPaymentMethod,
}: {
  orderId: string;
  merchantSlug?: string;
  allowChooseAnotherPaymentMethod: boolean;
  onChooseAnotherPaymentMethod?: () => void;
}) {
  const merchant = useMerchantSafe();
  const [snapshotExitState, setSnapshotExitState] = useState<{
    orderId: string;
    allowed: boolean;
  } | null>(null);
  const canChooseFromSnapshot =
    snapshotExitState?.orderId === orderId ? snapshotExitState.allowed : null;
  const basePath =
    merchant?.basePath ??
    (merchantSlug ? `/${encodeURIComponent(merchantSlug)}` : '');
  const checkoutReturnHref = orderId
    ? `${basePath}/checkout?orderId=${encodeURIComponent(orderId)}`
    : undefined;
  const chooseAnotherPaymentMethod =
    onChooseAnotherPaymentMethod ??
    (allowChooseAnotherPaymentMethod && checkoutReturnHref
      ? () => window.location.assign(checkoutReturnHref)
      : undefined);
  const canExitFromClosedFallback = Boolean(
    chooseAnotherPaymentMethod && canChooseFromSnapshot === true
  );

  function setSnapshotExitAllowed(allowed: boolean) {
    setSnapshotExitState({ orderId, allowed });
  }

  return {
    chooseAnotherPaymentMethod,
    canExitFromClosedFallback,
    setSnapshotExitAllowed,
  };
}
