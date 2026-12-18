import { act, renderHook } from '@testing-library/react-native';
import type { WalletData } from '@/hooks/wallet-query';
import { useWalletRouteActionSetup } from './use-wallet-route-action-setup';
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

it('consumes only a confirmed cancellation for this route and wallet', () => {
  const older = createWalletContentProps().activeSavingsGoal;
  const created = { ...older, id: 'new-plan' };
  const refetch = jest.fn();
  const { result, rerender } = renderHook(
    ({
      present,
      scopeKey,
      goalId,
    }: {
      present: boolean;
      scopeKey: string;
      goalId: string;
    }) => {
      const { goalPin } = useWalletSavingsSheetState('savings', goalId);
      return useWalletSavingsGoalDisplay({
        goalPin,
        merchantId: 'merchant',
        ownerId: scopeKey,
        refetch,
        routeAction: 'savings',
        scopeKey,
        showFundPanel: false,
        wallet: {
          balance: 0,
          loyalty_points: 0,
          active_savings_goal: older,
          savings_goals: present ? [older, created] : [older],
        },
      });
    },
    { initialProps: { present: true, scopeKey: 'a', goalId: created.id } }
  );
  expect(result.current.selectedGoal?.id).toBe(created.id);
  act(() => result.current.onGoalCancelled(created.id));
  rerender({ present: false, scopeKey: 'a', goalId: created.id });
  expect(result.current.missingRequestedGoal).toBe(false);
  expect(refetch).not.toHaveBeenCalled();
  rerender({ present: false, scopeKey: 'b', goalId: created.id });
  expect(result.current.missingRequestedGoal).toBe(true);
  expect(result.current.selectedGoal).toBeNull();
  rerender({ present: false, scopeKey: 'a', goalId: 'unrelated' });
  expect(result.current.missingRequestedGoal).toBe(true);
});

const mockNavigation = { setParams: jest.fn() };
jest.mock('expo-router', () => ({ useNavigation: () => mockNavigation }));

type WalletLink = {
  action?: string;
  savingsGoalId?: string;
  savingsAmount?: string;
};
const link: WalletLink = {
  action: 'savings',
  savingsGoalId: 'new-plan',
  savingsAmount: '2500',
};

function renderLinkedWallet(initial: WalletLink) {
  const older = createWalletContentProps().activeSavingsGoal;
  const created = { ...older, id: 'new-plan' };
  const refetch = jest.fn();
  return renderHook(
    ({ action, savingsGoalId }: WalletLink) => {
      const sheet = useWalletSavingsSheetState(action, savingsGoalId);
      useWalletRouteActionSetup({
        bankTransfer: {
          canCreateFundingAccount: false,
          createFundingAccount: jest.fn(),
          hasFundingAccount: false,
          hasWalletData: true,
          isCreating: false,
          needsPhone: false,
        },
        customerId: 'owner',
        routeAction: action,
        routeSavingsGoalId: sheet.goalPin.routeGoalId,
        routeIntentId: undefined,
        routeRequiredAmount: '',
        walletReturnTo: undefined,
        setFundAmount: jest.fn(),
        setFundReturnTo: jest.fn(),
        setShowFundPanel: jest.fn(),
        setShowRedeemPanel: jest.fn(),
        setShowSavingsProgressModal: sheet.setShowSavingsProgressModal,
      });
      const view = useWalletSavingsGoalDisplay({
        goalPin: sheet.goalPin,
        merchantId: 'merchant',
        ownerId: 'owner',
        refetch,
        routeAction: action,
        scopeKey: 'merchant:owner',
        showFundPanel: false,
        wallet: {
          balance: 0,
          loyalty_points: 0,
          active_savings_goal: older,
          savings_goals:
            savingsGoalId === created.id ? [older, created] : [older],
        },
      });
      return { ...sheet, ...view };
    },
    { initialProps: initial }
  );
}

it('retires the saved link without selecting another plan under the confirmation', () => {
  mockNavigation.setParams.mockClear();
  const { result, rerender, unmount } = renderLinkedWallet(link);
  act(() => result.current.onGoalCancelled('new-plan'));
  expect(mockNavigation.setParams).toHaveBeenCalledTimes(1);
  const saved = { ...link, ...mockNavigation.setParams.mock.calls[0][0] };
  expect(saved).toStrictEqual({
    action: undefined,
    savingsGoalId: undefined,
    savingsAmount: undefined,
  });
  rerender(saved);
  expect(result.current.showSavingsProgressModal).toBe(true);
  expect(result.current.missingRequestedGoal).toBe(false);
  expect(result.current.selectedGoal).toBeNull();
  expect(result.current.display?.activeSavingsGoal).toBeNull();
  act(() => result.current.setShowSavingsProgressModal(false));
  expect(result.current.selectedGoal?.id).toBe(
    createWalletContentProps().activeSavingsGoal?.id
  );
  unmount();
  const restored = renderLinkedWallet(saved);
  expect(restored.result.current.showSavingsProgressModal).toBe(false);
  expect(restored.result.current.missingRequestedGoal).toBe(false);
});

it('ignores a late confirmation after a different goal or action arrives', () => {
  mockNavigation.setParams.mockClear();
  const { result, rerender } = renderLinkedWallet(link);
  const late = result.current.onGoalCancelled;
  rerender({ ...link, savingsGoalId: 'another-plan' });
  act(() => late('new-plan'));
  expect(result.current.missingRequestedGoal).toBe(true);
  rerender({ ...link, action: 'fund' });
  act(() => result.current.onGoalCancelled('new-plan'));
  expect(mockNavigation.setParams).not.toHaveBeenCalled();
});

it('also retires a link when the sheet was closed while cancellation settled', () => {
  mockNavigation.setParams.mockClear();
  const { result, rerender } = renderLinkedWallet(link);
  act(() => result.current.setShowSavingsProgressModal(false));
  act(() => result.current.onGoalCancelled('new-plan'));
  expect(mockNavigation.setParams).toHaveBeenCalledTimes(1);
  rerender({});
  expect(result.current.showSavingsProgressModal).toBe(false);
  expect(result.current.selectedGoal?.id).toBe(
    createWalletContentProps().activeSavingsGoal?.id
  );
});
