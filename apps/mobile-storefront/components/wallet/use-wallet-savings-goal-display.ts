import { useEffect, useState } from 'react';
import type { usePinnedSavingsGoal } from './use-pinned-savings-goal';
import { usePrimaryWalletWatch } from './use-primary-wallet-watch';
import { useWalletBalanceContractWarning } from './use-wallet-balance-contract-warning';
import { deriveWalletDisplayData } from './wallet-screen.helpers';

export function useWalletSavingsGoalDisplay({
  goalPin,
  merchantId,
  ownerId,
  routeAction,
  refetch,
  ...watch
}: Parameters<typeof usePrimaryWalletWatch>[0] & {
  goalPin: ReturnType<typeof usePinnedSavingsGoal>;
  merchantId: string | undefined;
  ownerId: string;
  routeAction: string | undefined;
}) {
  useWalletBalanceContractWarning({
    merchantId,
    ownerId,
    walletData: watch.wallet,
  });
  const wallet = usePrimaryWalletWatch({ ...watch, refetch });
  // Only a confirmed in-sheet cancellation consumes this exact link.
  // The sheet holds its confirmation while the cancelled goal leaves the list.
  const routeKey = JSON.stringify([
    watch.scopeKey,
    routeAction,
    goalPin.routeGoalId,
  ]);
  const [cancelled, setCancelled] = useState<string | null>(null);
  if (cancelled && cancelled !== routeKey) setCancelled(null);
  const onGoalCancelled = (id: string) => {
    if (id === goalPin.routeGoalId) setCancelled(routeKey);
  };
  const display = wallet && deriveWalletDisplayData(wallet, goalPin.goalId);
  // A cached wallet can omit the linked goal. Refresh it and hold the sheet
  // until it can open the named plan without falling back to another goal.
  const missingRequestedGoalId =
    routeAction === 'savings' &&
    cancelled !== routeKey &&
    wallet &&
    goalPin.routeGoalId !== display?.activeSavingsGoal?.id
      ? goalPin.routeGoalId
      : undefined;
  const missingRequestedGoal = Boolean(missingRequestedGoalId);
  const selectedGoal = missingRequestedGoal
    ? null
    : (display?.activeSavingsGoal ?? null);
  goalPin.noteShown(selectedGoal);
  useEffect(() => {
    if (missingRequestedGoalId) void refetch();
  }, [missingRequestedGoalId, refetch]);
  return { display, missingRequestedGoal, selectedGoal, onGoalCancelled };
}
