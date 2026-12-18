import { buildCreditToggleHandlers } from './credit-toggle-handlers';

describe('buildCreditToggleHandlers', () => {
  it('returns undefined handlers when callbacks are omitted', () => {
    const handlers = buildCreditToggleHandlers({
      savingsIsActive: false,
      savingsPortion: 5000,
      walletIsActive: false,
      walletPortion: 2500,
    });

    expect(handlers.handleSavingsToggle).toBeUndefined();
    expect(handlers.handleWalletToggle).toBeUndefined();
  });

  it('enables savings with goalId and portion when inactive and clears it when active', () => {
    const onSavingsToggle = jest.fn();

    const inactive = buildCreditToggleHandlers({
      onSavingsToggle,
      savingsGoalId: 'goal-1',
      savingsIsActive: false,
      savingsPortion: 5000,
      walletIsActive: false,
      walletPortion: 0,
    });
    inactive.handleSavingsToggle?.();
    expect(onSavingsToggle).toHaveBeenCalledWith({
      use: true,
      goalId: 'goal-1',
      amount: 5000,
    });

    const inactiveWithoutGoal = buildCreditToggleHandlers({
      onSavingsToggle,
      savingsIsActive: false,
      savingsPortion: 3000,
      walletIsActive: false,
      walletPortion: 0,
    });
    inactiveWithoutGoal.handleSavingsToggle?.();
    expect(onSavingsToggle).toHaveBeenLastCalledWith({
      use: true,
      goalId: null,
      amount: 3000,
    });

    const active = buildCreditToggleHandlers({
      onSavingsToggle,
      savingsGoalId: 'goal-1',
      savingsIsActive: true,
      savingsPortion: 5000,
      walletIsActive: false,
      walletPortion: 0,
    });
    active.handleSavingsToggle?.();
    expect(onSavingsToggle).toHaveBeenLastCalledWith({
      use: false,
      goalId: null,
      amount: 0,
    });
  });

  it('enables wallet with portion when inactive and clears it when active', () => {
    const onWalletToggle = jest.fn();

    const inactive = buildCreditToggleHandlers({
      onWalletToggle,
      savingsIsActive: false,
      savingsPortion: 0,
      walletIsActive: false,
      walletPortion: 2500,
    });
    inactive.handleWalletToggle?.();
    expect(onWalletToggle).toHaveBeenCalledWith({
      use: true,
      amount: 2500,
    });

    const active = buildCreditToggleHandlers({
      onWalletToggle,
      savingsIsActive: false,
      savingsPortion: 0,
      walletIsActive: true,
      walletPortion: 2500,
    });
    active.handleWalletToggle?.();
    expect(onWalletToggle).toHaveBeenLastCalledWith({
      use: false,
      amount: 0,
    });
  });
});
