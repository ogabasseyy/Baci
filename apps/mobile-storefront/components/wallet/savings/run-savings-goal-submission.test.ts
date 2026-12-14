import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { Alert } from 'react-native';
import { runSavingsGoalSubmission } from './run-savings-goal-submission';
import {
  createInput,
  validation,
} from './run-savings-goal-submission.test-support';

const mockEnrolled = jest.fn();
let mockAccount = { id: 'user-1' };
jest.mock('@/services/analytics-core', () => ({
  trackEvent: (...args: unknown[]) => mockEnrolled(...args),
}));
jest.mock('@/services/storefront-measurement', () => ({
  storefrontMeasurement: {
    get account() {
      return mockAccount;
    },
  },
}));

const mockCreateSavingsGoal =
  jest.fn<
    (...args: unknown[]) => Promise<{ goalId: string; success: boolean }>
  >();
const mockRandomUUID = jest.fn();
const mockScheduleSavingsReminderNotification =
  jest.fn<(...args: unknown[]) => Promise<string | null>>();
const mockCancelSavingsReminderNotification =
  jest.fn<(...args: unknown[]) => Promise<boolean>>();

jest.mock('expo-crypto', () => ({
  randomUUID: () => mockRandomUUID(),
}));

jest.mock('@/lib/customer-savings', () => ({
  createSavingsGoal: (...args: unknown[]) => mockCreateSavingsGoal(...args),
}));

jest.mock('@/services/savings-reminder-notifications', () => ({
  cancelSavingsReminderNotification: (...args: unknown[]) =>
    mockCancelSavingsReminderNotification(...args),
  scheduleSavingsReminderNotification: (...args: unknown[]) =>
    mockScheduleSavingsReminderNotification(...args),
}));

describe('runSavingsGoalSubmission', () => {
  beforeEach(() => {
    mockAccount = { id: 'user-1' };
    jest.clearAllMocks();
    jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
    mockRandomUUID.mockReturnValue('initial-key-1');
    mockCreateSavingsGoal.mockResolvedValue({
      goalId: 'goal-1',
      success: true,
    });
    mockCancelSavingsReminderNotification.mockResolvedValue(true);
    mockScheduleSavingsReminderNotification.mockResolvedValue('reminder-1');
  });

  it('reuses the stored goal key when retrying submission', async () => {
    const input = createInput({ goalIdempotencyKey: 'stored-goal-key' });
    await runSavingsGoalSubmission(input, validation);
    expect(mockCreateSavingsGoal).toHaveBeenCalledWith(
      expect.objectContaining({ goalIdempotencyKey: 'stored-goal-key' })
    );
  });

  it('sends the Santa target and agreed daily card schedule with the regular goal request', async () => {
    const input = createInput({
      santaTargetPercent: 80,
      sourceMode: 'auto_debit',
      selectedPaymentMethodId: 'synthetic-card',
      contributionValue: 25000,
      maturityDate: '2026-12-25',
    });
    await runSavingsGoalSubmission(input, validation);
    expect(mockCreateSavingsGoal).toHaveBeenCalledWith(
      expect.objectContaining({
        autoDebitAuthorized: true,
        contributionAmount: 25000,
        contributionFrequency: 'daily',
        initialContributionAmount: 0,
        maturityDate: '2026-12-25',
        metadata: { santaSavingsTargetPercent: 80 },
        preferredDebitTime: '06:20',
        savedPaymentMethodId: 'synthetic-card',
        targetAmount: 800000,
      })
    );
  });

  it('requires manual resubmission after an idempotency payload mismatch', async () => {
    mockCreateSavingsGoal.mockRejectedValueOnce(
      new Error('mismatched_goal_idempotency_payload')
    );
    const input = createInput({ goalIdempotencyKey: 'stored-goal-key' });
    await runSavingsGoalSubmission(input, validation);
    expect(mockCreateSavingsGoal).toHaveBeenCalledTimes(1);
    expect(input.setGoalIdempotencyKey).toHaveBeenCalledWith(null);
    expect(input.setFormError).toHaveBeenCalledWith(
      'Your plan details changed. Please submit again to create your plan.'
    );
  });

  it.each([
    'success',
    'failure',
    'account switch',
  ])('does not overlay a changed context after late %s', async (outcome) => {
    let finish: (value: { goalId: string; success: boolean }) => void = () =>
      undefined;
    let fail: (error: Error) => void = () => undefined;
    const pending = new Promise<{ goalId: string; success: boolean }>(
      (resolve, reject) => {
        finish = resolve;
        fail = reject;
      }
    );
    mockCreateSavingsGoal.mockReturnValueOnce(pending);
    const input = createInput({
      santaTargetPercent: 80,
      submittingUserId: 'user-1',
    });
    let current = true;
    const submission = runSavingsGoalSubmission(
      input,
      validation,
      () => current
    );
    current = false;
    if (outcome === 'account switch') mockAccount = { id: 'user-2' };
    if (outcome !== 'failure') finish({ goalId: 'goal-1', success: true });
    else fail(new Error('Late failure'));
    await submission;
    if (outcome === 'success')
      expect(mockEnrolled).toHaveBeenCalledWith(
        'santa_savings_enrolled',
        { surface: 'savings' },
        { flush: true }
      );
    else expect(mockEnrolled).not.toHaveBeenCalled();
    expect(input.setShowSuccessModal).not.toHaveBeenCalled();
    expect(input.setShowTransferModal).not.toHaveBeenCalled();
    expect(input.setFormError).not.toHaveBeenCalled();
    expect(Alert.alert).not.toHaveBeenCalled();
  });

  it('creates a manual savings goal, schedules the reminder and opens the success modal', async () => {
    const input = createInput();

    await runSavingsGoalSubmission(input, validation);

    expect(mockEnrolled).not.toHaveBeenCalled();
    expect(input.setInitialContributionIdempotencyKey).toHaveBeenCalledWith(
      'initial-key-1'
    );
    expect(mockCreateSavingsGoal).toHaveBeenCalledWith(
      expect.objectContaining({
        initialContributionIdempotencyKey: 'initial-key-1',
        productId: 'product-1',
        sourceMode: 'manual',
        startDate: '2026-05-22',
        variantId: 'variant-1',
      })
    );
    expect(mockScheduleSavingsReminderNotification).toHaveBeenCalledWith(
      expect.objectContaining({ goalId: 'goal-1' })
    );
    expect(input.setShowSuccessModal).toHaveBeenCalledWith(true);
    expect(input.setFormError).toHaveBeenLastCalledWith(null);
  });

  it('submits the selected variant identity instead of a stale route variant', async () => {
    const selectedProduct = {
      ...validation.selectedProduct,
      price: 850000,
      variantId: 'variant-256',
      variantLabel: 'Storage: 256GB',
    };
    const input = createInput({ selectedProduct });

    await runSavingsGoalSubmission(input, {
      formattedStartDate: '2026-05-22',
      selectedProduct,
    });

    expect(mockCreateSavingsGoal).toHaveBeenCalledWith(
      expect.objectContaining({
        productId: 'product-1',
        variantId: 'variant-256',
      })
    );
  });

  it('surfaces an error when savings goal creation returns success false', async () => {
    mockCreateSavingsGoal.mockResolvedValue({
      goalId: 'goal-1',
      success: false,
    });
    const input = createInput();

    await runSavingsGoalSubmission(input, validation);

    expect(input.setFormError).toHaveBeenCalledWith(
      'Unable to create savings plan.'
    );
    expect(Alert.alert).toHaveBeenCalledWith(
      'Unable to create plan',
      'Unable to create savings plan.'
    );
    expect(input.setShowSuccessModal).not.toHaveBeenCalled();
  });

  it('switches from review to wallet funding for insufficient balance', async () => {
    const error = Object.assign(new Error('Insufficient wallet balance'), {
      code: 'INSUFFICIENT_WALLET_BALANCE',
    });
    mockCreateSavingsGoal.mockRejectedValue(error);
    const input = createInput();

    await runSavingsGoalSubmission(input, validation);

    expect(input.setShowFundingModal).toHaveBeenCalledWith(false);
    expect(input.setShowPreviewModal).toHaveBeenCalledWith(false);
    expect(input.setShowTransferModal).toHaveBeenCalledWith(true);
    expect(Alert.alert).not.toHaveBeenCalledWith(
      'Unable to create plan',
      expect.any(String)
    );
  });

  it('opens wallet funding for a Santa shopper without a funding account', async () => {
    mockCreateSavingsGoal.mockRejectedValue(
      Object.assign(new Error('Insufficient wallet balance'), {
        code: 'INSUFFICIENT_WALLET_BALANCE',
      })
    );
    const input = createInput({ santaTargetPercent: 80, fundingAccount: null });

    await runSavingsGoalSubmission(input, validation);

    expect(input.setShowPreviewModal).toHaveBeenCalledWith(false);
    expect(input.setShowTransferModal).toHaveBeenCalledWith(true);
    expect(input.setShowSuccessModal).not.toHaveBeenCalled();
  });

  it('falls through to the generic error for insufficient balance without a funding account', async () => {
    const error = Object.assign(new Error('Insufficient wallet balance'), {
      code: 'INSUFFICIENT_WALLET_BALANCE',
    });
    mockCreateSavingsGoal.mockRejectedValue(error);
    const input = createInput({ fundingAccount: null });

    await runSavingsGoalSubmission(input, validation);

    expect(input.setShowTransferModal).not.toHaveBeenCalledWith(true);
    expect(input.setFormError).toHaveBeenCalledWith(
      'Insufficient wallet balance'
    );
    expect(Alert.alert).toHaveBeenCalledWith(
      'Unable to create plan',
      'Insufficient wallet balance'
    );
  });

  it('keeps success visible when wallet data refresh fails after creation', async () => {
    const input = createInput({
      refetch: jest.fn(() => Promise.reject(new Error('Refresh failed'))),
    });

    await runSavingsGoalSubmission(input, validation);

    expect(input.setShowSuccessModal).toHaveBeenCalledWith(true);
    expect(input.setFormError).toHaveBeenLastCalledWith(
      'Plan created but unable to refresh wallet data.'
    );
  });

  it('defers the initial contribution for bank transfer and opens plan funding', async () => {
    const setCreatedGoalId = jest.fn();
    const input = createInput({
      deferInitialContribution: true,
      setCreatedGoalId,
    });

    await runSavingsGoalSubmission(input, validation);

    expect(mockCreateSavingsGoal).toHaveBeenCalledWith(
      expect.objectContaining({
        initialContributionAmount: 0,
        initialContributionIdempotencyKey: undefined,
      })
    );
    expect(setCreatedGoalId).toHaveBeenCalledWith('goal-1');
    expect(input.setShowTransferModal).toHaveBeenCalledWith(true);
    expect(input.setShowSuccessModal).not.toHaveBeenCalled();
  });
});
