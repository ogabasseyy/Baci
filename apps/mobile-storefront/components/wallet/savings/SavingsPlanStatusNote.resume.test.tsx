import AsyncStorage from '@react-native-async-storage/async-storage';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import Colors from '@/constants/Colors';
import {
  rememberPlanInterestAnswer,
  resetPlanInterestAnswers,
} from './plan-interest-answers';
import { SavingsPlanStatusNote } from './SavingsPlanStatusNote';
import { resetAutoSetupRetries } from './use-auto-retry-setup';

jest.mock('./use-goal-wallet-setup-poll', () => ({
  useGoalWalletSetupPoll: () => ({ slow: false, checkAgain: jest.fn() }),
}));
const mockFunding = jest.fn();
const mockSetupHook = jest.fn();
jest.mock('./use-savings-plan-funding', () => ({
  useSavingsPlanFunding: (...args: unknown[]) => mockFunding(...args),
}));
jest.mock('./use-savings-goal-setup', () => ({
  useSavingsGoalSetup: (...args: unknown[]) => mockSetupHook(...args),
}));
jest.mock('@/lib/is-piggyvest-primary-merchant', () => ({
  isPiggyvestPrimaryMerchant: () => true,
}));

const refresh = jest.fn();
const submit = jest.fn();
const retry = jest.fn().mockResolvedValue(true);
const setChoice = jest.fn();
const setupState = (change: Record<string, unknown> = {}) => ({
  choice: null,
  setChoice,
  submitting: false,
  attempted: false,
  error: null,
  submit,
  retry,
  ...change,
});
const status = (planFundingPhase: string, requiresBvn = false) =>
  mockFunding.mockReturnValue({
    planFundingPhase,
    planFundingRequiresBvn: requiresBvn,
    fetchExistingPlanFunding: refresh,
  });
const noteElement = () => (
  <SavingsPlanStatusNote
    colors={Colors.light}
    goalId="goal-1"
    identityKey="user-1"
    merchantId="merchant-1"
  />
);
const renderNote = () => render(noteElement());

beforeEach(async () => {
  await AsyncStorage.clear();
  jest.clearAllMocks();
  resetAutoSetupRetries();
  resetPlanInterestAnswers();
  retry.mockResolvedValue(true);
  mockSetupHook.mockReturnValue(setupState());
});

describe('existing-goal setup prompt', () => {
  it('asks the interest question, with no answer preselected, once status says not started', async () => {
    status('not_started');
    renderNote();
    expect(await screen.findByText('Earn interest on this plan?')).toBeTruthy();
    expect(
      screen.getByRole('radio', { name: 'Yes, earn interest' })
    ).toHaveProp(
      'accessibilityState',
      expect.objectContaining({ checked: false })
    );
    expect(
      screen.getByRole('radio', { name: 'No, do not earn interest' })
    ).toHaveProp(
      'accessibilityState',
      expect.objectContaining({ checked: false })
    );
  });

  it('keeps Finish setting up disabled until the customer has chosen', async () => {
    status('not_started');
    renderNote();
    await screen.findByText('Earn interest on this plan?');
    const button = screen.getByRole('button', { name: 'Finish setting up' });
    expect(button).toBeDisabled();
    fireEvent.press(button);
    expect(submit).not.toHaveBeenCalled();
  });

  it('enables Finish setting up after a choice and submits it', async () => {
    status('not_started');
    mockSetupHook.mockReturnValue(setupState({ choice: false }));
    renderNote();
    await screen.findByText('Earn interest on this plan?');
    fireEvent.press(screen.getByRole('button', { name: 'Finish setting up' }));
    expect(submit).toHaveBeenCalledTimes(1);
  });

  it('passes the chosen answer to the setup hook', async () => {
    status('not_started');
    renderNote();
    await screen.findByText('Earn interest on this plan?');
    fireEvent.press(screen.getByRole('radio', { name: 'Yes, earn interest' }));
    expect(setChoice).toHaveBeenCalledWith(true);
    fireEvent.press(
      screen.getByRole('radio', { name: 'No, do not earn interest' })
    );
    expect(setChoice).toHaveBeenLastCalledWith(false);
  });

  it('re-reads status once an attempt settles', () => {
    status('not_started');
    renderNote();
    const options = mockSetupHook.mock.calls[0][0] as { onSettled: () => void };
    options.onSettled();
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it('shows the button disabled, not hidden, while status is re-read after an attempt', () => {
    status('loading');
    mockSetupHook.mockReturnValue(
      setupState({ choice: true, attempted: true })
    );
    renderNote();
    expect(
      screen.getByRole('button', { name: 'Finish setting up' })
    ).toBeDisabled();
  });

  it.each([
    'idle',
    'loading',
    'pending',
    'ready',
    'unavailable',
    'error',
  ])('offers no setup while status is %s', (phase) => {
    status(phase);
    renderNote();
    expect(screen.queryByText('Finish setting up')).toBeNull();
    expect(screen.queryByText('Earn interest on this plan?')).toBeNull();
  });

  it('offers no setup without an available primary verdict', () => {
    status('not_started', true);
    expect(renderNote().toJSON()).toBeNull();
  });

  it('shows a safe error and keeps status re-reading after a failed attempt', async () => {
    status('not_started');
    mockSetupHook.mockReturnValue(
      setupState({
        choice: true,
        error: "We couldn't confirm this goal's setup.",
      })
    );
    renderNote();
    await screen.findByText('Earn interest on this plan?');
    expect(screen.getByText(/couldn't confirm/)).toBeTruthy();
  });
});

describe('bugfix: a plan whose first setup start never landed asked the interest question again', () => {
  it('finishes setup with the form answer and shows the calm card instead', async () => {
    rememberPlanInterestAnswer('goal-1', false);
    status('not_started');
    renderNote();
    await act(async () => {});
    expect(submit).toHaveBeenCalledWith(false);
    expect(setChoice).toHaveBeenCalledWith(false);
    expect(screen.getByText('Getting your plan ready')).toBeOnTheScreen();
    expect(screen.queryByText(/earn interest/i)).toBeNull();
  });

  it('asks as usual, answer preselected, if that submit fails', async () => {
    rememberPlanInterestAnswer('goal-1', true);
    mockSetupHook.mockReturnValue(
      setupState({ choice: true, attempted: true, error: 'failed' })
    );
    status('not_started');
    renderNote();
    await act(async () => {});
    expect(screen.queryByText('Getting your plan ready')).toBeNull();
  });
});

describe('recovering the interest choice after restarting the app', () => {
  it.each([
    ['1', true],
    ['0', false],
  ] as const)('waits for the stored answer %s before offering a new choice', async (raw, answer) => {
    let resolveRead: (value: string) => void = () => undefined;
    jest.spyOn(AsyncStorage, 'getItem').mockImplementationOnce(
      () =>
        new Promise<string>((resolve) => {
          resolveRead = resolve;
        })
    );
    status('not_started');
    const view = renderNote();
    await act(async () => {});
    expect(screen.queryByRole('radio')).toBeNull();
    expect(screen.queryByText('Finish setting up')).toBeNull();
    expect(screen.getByText('Getting your plan ready')).toBeOnTheScreen();
    expect(submit).not.toHaveBeenCalled();

    await act(async () => resolveRead(raw));
    view.rerender(noteElement());
    expect(setChoice).toHaveBeenCalledWith(answer);
    expect(submit).toHaveBeenCalledTimes(1);
    expect(submit).toHaveBeenCalledWith(answer);
    expect(screen.queryByRole('radio')).toBeNull();
  });

  it('requires a fresh choice if reading the saved answer fails', async () => {
    jest
      .spyOn(AsyncStorage, 'getItem')
      .mockRejectedValueOnce(new Error('device unavailable'));
    status('not_started');
    renderNote();
    expect(
      await screen.findByText('Earn interest on this plan?')
    ).toBeOnTheScreen();
    expect(
      screen.getByRole('button', { name: 'Finish setting up' })
    ).toBeDisabled();
    expect(submit).not.toHaveBeenCalled();
    fireEvent.press(
      screen.getByRole('radio', { name: 'No, do not earn interest' })
    );
    expect(setChoice).toHaveBeenCalledWith(false);
  });
});
