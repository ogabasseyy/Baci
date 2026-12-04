import { act, renderHook } from '@testing-library/react-native';
import type { WalletData } from '@/hooks/wallet-query';
import {
  useWalletSavingsGoalDisplay,
  useWalletSavingsSheetState,
} from './use-wallet-savings-sheet-state';

jest.mock('./use-primary-wallet-watch', () => ({
  usePrimaryWalletWatch: ({ wallet }: { wallet?: WalletData }) => wallet,
}));
jest.mock('./use-wallet-balance-contract-warning', () => ({
  useWalletBalanceContractWarning: jest.fn(),
}));

// Local UI state only: nothing here needs PiggyVest.
describe('server keeps PiggyVest off: useWalletSavingsSheetState', () => {
  it('opens on a savings route and passes the route goal through', () => {
    const { result } = renderHook(() =>
      useWalletSavingsSheetState('savings', 'goal-r')
    );
    expect(result.current.showSavingsProgressModal).toBe(true);
    expect(result.current.goalPin.goalId).toBe('goal-r');
  });

  it('starts closed elsewhere and tracks a contribution in flight', () => {
    const { result } = renderHook(() =>
      useWalletSavingsSheetState(undefined, undefined)
    );
    expect(result.current.showSavingsProgressModal).toBe(false);
    act(() => result.current.setIsAddingSavingsContribution(true));
    expect(result.current.isAddingSavingsContribution).toBe(true);
  });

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
});
