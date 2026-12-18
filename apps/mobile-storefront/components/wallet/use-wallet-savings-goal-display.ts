import { useNavigation } from 'expo-router';
import { useEffect, useState } from 'react';
import type { usePinnedSavingsGoal } from './use-pinned-savings-goal';
import { usePrimaryWalletWatch } from './use-primary-wallet-watch';
import { useWalletBalanceContractWarning } from './use-wallet-balance-contract-warning';
import { deriveWalletDisplayData } from './wallet-screen.helpers';
import type { WalletScreenProps } from './wallet-screen.types';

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
  // Address this wallet screen even if cancellation finished after blur.
  const navigation = useNavigation<{
    setParams(params: WalletScreenProps): void;
  }>();
  const { scopeKey } = watch;
  const { routeGoalId, sheetOpen } = goalPin;
  const key = JSON.stringify([scopeKey, routeAction, routeGoalId]);
  const [link, setLink] = useState({ key, scopeKey, cancelled: false });
  // The confirmation owns its held goal until dismissal. Do not select a
  // different plan when navigation removes the link or the wallet refreshes.
  const cleared = !routeAction && !routeGoalId;
  const cancelled =
    link.cancelled &&
    ((link.key === key && !cleared) ||
      (cleared && sheetOpen && link.scopeKey === scopeKey));
  if (link.key !== key || link.cancelled !== cancelled)
    setLink({ key, scopeKey, cancelled });
  const onGoalCancelled = (id: string) => {
    if (routeAction !== 'savings' || id !== routeGoalId) return;
    setLink((current) =>
      current.key === key ? { ...current, cancelled: true } : current
    );
  };
  useEffect(() => {
    if (cancelled && routeAction === 'savings' && routeGoalId) {
      navigation.setParams({
        action: undefined,
        savingsGoalId: undefined,
        savingsAmount: undefined,
      });
    }
  }, [cancelled, navigation, routeAction, routeGoalId]);
  const data = wallet && deriveWalletDisplayData(wallet, goalPin.goalId);
  const display =
    cancelled && data
      ? { ...data, activeSavingsGoal: null, showQuickSave: false }
      : data;
  // A cached wallet can omit the linked goal. Refresh it and hold the sheet
  // until it can open the named plan without falling back to another goal.
  const missingRequestedGoalId =
    routeAction === 'savings' &&
    !cancelled &&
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
