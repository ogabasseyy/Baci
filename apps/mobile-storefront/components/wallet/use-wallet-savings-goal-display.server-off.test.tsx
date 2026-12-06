import { renderHook } from '@testing-library/react-native';
import type { WalletData } from '@/hooks/wallet-query';
import { useWalletSavingsGoalDisplay } from './use-wallet-savings-goal-display';
import { useWalletSavingsSheetState } from './use-wallet-savings-sheet-state';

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
