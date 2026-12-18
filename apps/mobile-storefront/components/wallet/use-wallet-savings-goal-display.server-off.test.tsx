import { renderHook } from '@testing-library/react-native';
import type { WalletData } from '@/hooks/wallet-query';
import { useWalletSavingsGoalDisplay } from './use-wallet-savings-goal-display';
import { useWalletSavingsSheetState } from './use-wallet-savings-sheet-state';
import { createWalletContentProps } from './wallet-content.test-utils';

jest.mock('./use-primary-wallet-watch', () => ({
  usePrimaryWalletWatch: ({ wallet }: { wallet?: WalletData }) => wallet,
}));
jest.mock('./use-wallet-balance-contract-warning', () => ({
  useWalletBalanceContractWarning: jest.fn(),
}));

it('refreshes each different missing goal without showing an unrelated plan', () => {
  const refetch = jest.fn();
  const { result, rerender } = renderHook(
    ({ goalId }: { goalId: string }) => {
      const { goalPin } = useWalletSavingsSheetState('savings', goalId);
      return useWalletSavingsGoalDisplay({
        goalPin,
        merchantId: 'merchant',
        ownerId: 'owner',
        refetch,
        routeAction: 'savings',
        scopeKey: 'merchant:owner',
        wallet: { balance: 0, loyalty_points: 0, savings_goals: [] },
        showFundPanel: false,
      });
    },
    { initialProps: { goalId: 'goal-a' } }
  );
  expect(result.current.missingRequestedGoal).toBe(true);
  expect(result.current.selectedGoal).toBeNull();
  expect(refetch).toHaveBeenCalledTimes(1);

  rerender({ goalId: 'goal-b' });
  expect(result.current.missingRequestedGoal).toBe(true);
  expect(result.current.selectedGoal).toBeNull();
  expect(refetch).toHaveBeenCalledTimes(2);
});

it('withholds an older active plan until the new manual plan arrives', () => {
  const older = createWalletContentProps().activeSavingsGoal;
  const created = { ...older, id: 'new-plan' };
  const refetch = jest.fn();
  const { result, rerender } = renderHook(
    ({ fresh }: { fresh: boolean }) => {
      const { goalPin } = useWalletSavingsSheetState('savings', created.id);
      return useWalletSavingsGoalDisplay({
        goalPin,
        merchantId: 'merchant',
        ownerId: 'owner',
        refetch,
        routeAction: 'savings',
        scopeKey: 'merchant:owner',
        wallet: {
          balance: 0,
          loyalty_points: 0,
          active_savings_goal: older,
          savings_goals: fresh ? [older, created] : [older],
        },
        showFundPanel: false,
      });
    },
    { initialProps: { fresh: false } }
  );
  expect(result.current.missingRequestedGoal).toBe(true);
  expect(result.current.selectedGoal).toBeNull();
  expect(refetch).toHaveBeenCalledTimes(1);
  rerender({ fresh: true });
  expect(result.current.missingRequestedGoal).toBe(false);
  expect(result.current.selectedGoal?.id).toBe(created.id);
});
