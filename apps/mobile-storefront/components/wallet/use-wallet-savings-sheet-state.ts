import { useEffect, useState } from 'react';
import { usePinnedSavingsGoal } from './use-pinned-savings-goal';
import { usePrimaryWalletWatch } from './use-primary-wallet-watch';
import { useWalletBalanceContractWarning } from './use-wallet-balance-contract-warning';
import { deriveWalletDisplayData } from './wallet-screen.helpers';

/**
 * The wallet's savings sheet state: open or not, a contribution in flight,
 * and which goal is shown (pinned while the sheet is open or a contribution
 * is settling; see usePinnedSavingsGoal).
 */
export function useWalletSavingsSheetState(
  routeAction: string | undefined,
  savingsGoalId: string | string[] | undefined
) {
  const [showSavingsProgressModal, setShowSavingsProgressModal] = useState(
    routeAction === 'savings'
  );
  const [isAddingSavingsContribution, setIsAddingSavingsContribution] =
    useState(false);
  const goalPin = usePinnedSavingsGoal(
    showSavingsProgressModal || isAddingSavingsContribution,
    savingsGoalId
  );
  return {
    goalPin,
    isAddingSavingsContribution,
    setIsAddingSavingsContribution,
    setShowSavingsProgressModal,
    showSavingsProgressModal,
  };
}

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
  const display = wallet && deriveWalletDisplayData(wallet, goalPin.goalId);
  // A cached wallet can omit the linked goal. Refresh it and hold the sheet
  // until it can open the named plan without falling back to another goal.
  const missingRequestedGoalId =
    routeAction === 'savings' &&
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
  return { display, missingRequestedGoal, selectedGoal };
}
