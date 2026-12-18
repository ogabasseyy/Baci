import type { SavingsSelection, WalletSelection } from './types';

export function buildCreditToggleHandlers(input: {
  onSavingsToggle?: (selection: SavingsSelection) => void;
  onWalletToggle?: (selection: WalletSelection) => void;
  savingsGoalId?: string | null;
  savingsIsActive: boolean;
  savingsPortion: number;
  walletIsActive: boolean;
  walletPortion: number;
}) {
  const {
    onSavingsToggle,
    onWalletToggle,
    savingsGoalId,
    savingsIsActive,
    savingsPortion,
    walletIsActive,
    walletPortion,
  } = input;

  return {
    handleSavingsToggle: onSavingsToggle
      ? () =>
          onSavingsToggle(
            savingsIsActive
              ? { use: false, goalId: null, amount: 0 }
              : {
                  use: true,
                  goalId: savingsGoalId ?? null,
                  amount: savingsPortion,
                }
          )
      : undefined,
    handleWalletToggle: onWalletToggle
      ? () =>
          onWalletToggle(
            walletIsActive
              ? { use: false, amount: 0 }
              : { use: true, amount: walletPortion }
          )
      : undefined,
  };
}
