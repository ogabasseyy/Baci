import { router } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { showAppAlert } from '@/components/ui/show-app-alert';
import { setClipboardString } from '@/lib/clipboard';
import { WALLET_TOP_UP_MIN_AMOUNT } from '@/lib/wallet-top-up-constants';
import { useAuthStore } from '@/stores/auth-store';
import { confirmPrimaryHeadStartBalance } from './confirm-primary-head-start-balance';
import {
  handOffToWallet,
  PLAN_ALREADY_CREATED_MESSAGE,
  PLAN_CREATED_OPEN_WALLET_MESSAGE,
  SIGN_IN_TO_START_SAVINGS_MESSAGE,
} from './hand-off-to-wallet';
import { walletHeadStarts } from './pending-wallet-head-start';
import { runBankTransferContribution } from './run-bank-transfer-contribution';
import { runSavingsCardAuthorization } from './run-savings-card-authorization';
import {
  runSavingsGoalSubmission,
  type UseStartSavingsSubmitInput,
} from './run-savings-goal-submission';
import { getSavingsStartReturnTo } from './start-savings-controller.utils';
import { wholeNairaHeadStart } from './start-savings-wallet-balance';
import { useWalletPinPrompt } from './use-wallet-pin-prompt';
import { validateSavingsInput } from './validate-savings-input';

export function useStartSavingsSubmit(input: UseStartSavingsSubmitInput) {
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isAuthorizingCard, setIsAuthorizingCard] = useState(false);
  const authorizationInFlightRef = useRef(false);
  const submitInFlightRef = useRef(false);
  // The signed-in account: none blocks a submit, a mid-submit switch cancels.
  const authUserId = useAuthStore((state) => state.user?.id);
  const authUserIdRef = useRef(authUserId);
  // Switching accounts and back still cancels a submit.
  const accountGenerationRef = useRef(0);
  // Navigation outlives the transfer state, which must clear after payment.
  const merchant = JSON.stringify([
    input.activeMerchantId,
    input.activeMerchantSlug,
  ]);
  const walletGoal = useRef<{ id: string; merchant: string } | null>(null);
  useEffect(() => {
    authUserIdRef.current = authUserId;
    walletGoal.current = null;
    accountGenerationRef.current += 1;
  }, [authUserId]);
  // Keep interrupted plans per account to prevent duplicate creation.
  const pendingPlansRef = useRef(
    new Map<string, { goalId: string; contextKey: string; handOff: boolean }>()
  );
  const contextRef = useRef({ active: true, key: '' });
  const mountedRef = useRef(true);
  const { requestProof, sheetProps: pinSheetProps } = useWalletPinPrompt();
  const contextKey = JSON.stringify([
    merchant,
    input.santaTargetPercent,
    input.selectedProduct,
    input.sourceMode,
    Boolean(input.isLumpSumMode),
    input.selectedPaymentMethodId,
    input.targetValue,
    input.contributionValue,
    input.effectiveInitialContribution,
    input.frequency,
    input.startDate,
    input.maturityDate,
    input.preferredDebitTime,
    input.interestChoice ?? null, // fixed once the plan exists
  ]);
  useEffect(() => {
    const context = { active: true, key: contextKey };
    contextRef.current = context;
    return () => {
      context.active = false;
    };
  }, [contextKey]);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const submitSavingsGoal = async (options?: {
    deferInitialContribution?: boolean;
    continueInWallet?: boolean;
    /** Confirm a fresh PiggyVest balance covers the head start first. */
    confirmPrimaryBalance?: boolean;
    /** Move the head start from the wallet as soon as the plan is ready. */
    payHeadStartFromWallet?: boolean;
  }) => {
    if (submitInFlightRef.current) {
      return;
    }
    const validation = validateSavingsInput(input);
    if (!validation.ok) {
      input.setFormError(validation.error);
      return;
    }
    if (!authUserIdRef.current) {
      input.setFormError(SIGN_IN_TO_START_SAVINGS_MESSAGE);
      return;
    }
    submitInFlightRef.current = true;
    setIsSubmitting(true);
    const release = () => {
      submitInFlightRef.current = false;
      if (mountedRef.current) setIsSubmitting(false);
    };
    const context = contextRef.current;
    const submittingUserId = authUserIdRef.current;
    const generation = accountGenerationRef.current;
    const stillCurrent = () =>
      context.active && accountGenerationRef.current === generation;
    const accountKey = submittingUserId ?? '';
    const pending = pendingPlansRef.current.get(accountKey) ?? null;
    const handOffRetry =
      pending?.handOff &&
      options?.continueInWallet &&
      pending.contextKey === context.key;
    if (pending && !handOffRetry) {
      input.setFormError(
        pending.handOff
          ? PLAN_ALREADY_CREATED_MESSAGE
          : PLAN_CREATED_OPEN_WALLET_MESSAGE
      );
      release();
      return;
    }
    if (options?.confirmPrimaryBalance) {
      // Ignore edits and account changes during the balance check.
      const refusal = await confirmPrimaryHeadStartBalance(input);
      const current = stillCurrent();
      if (refusal || !current) {
        if (refusal && current) input.setFormError(refusal);
        release();
        return;
      }
    }
    // Prefill the head start on the savings sheet, where the wallet PIN is checked.
    const continueInWallet = (goalId: string, amount: number) => {
      pendingPlansRef.current.delete(accountKey);
      if (options?.payHeadStartFromWallet)
        walletHeadStarts.remember(goalId, wholeNairaHeadStart(amount));
      router.replace({
        pathname: '/wallet',
        params: {
          action: 'savings',
          savingsGoalId: goalId,
          savingsAmount: String(wholeNairaHeadStart(amount)),
        },
      });
    };
    const record = (goalId: string, handOff: boolean) => {
      pendingPlansRef.current.set(accountKey, {
        goalId,
        contextKey: context.key,
        handOff,
      });
    };
    const onHandOffPending = (goalId: string) => record(goalId, true);
    const onPlanCreated = (goalId: string) => {
      record(goalId, false);
      if (!stillCurrent()) return;
      walletGoal.current =
        input.sourceMode === 'manual' ? { id: goalId, merchant } : null;
    };
    if (pending?.handOff) {
      await handOffToWallet(
        {
          ...input,
          onContinueInWallet: continueInWallet,
          onHandOffPending,
        },
        pending.goalId,
        stillCurrent
      ).finally(release);
      return;
    }
    await runSavingsGoalSubmission(
      {
        ...input,
        deferInitialContribution:
          options?.deferInitialContribution ?? input.deferInitialContribution,
        onContinueInWallet: options?.continueInWallet
          ? continueInWallet
          : undefined,
        onHandOffPending,
        onPlanCreated,
        submittingUserId,
      },
      validation,
      stillCurrent
    ).finally(() => {
      if (
        stillCurrent() &&
        pendingPlansRef.current.get(accountKey)?.handOff === false
      )
        pendingPlansRef.current.delete(accountKey);
      release();
    });
  };

  const submitBankTransferContribution = async () => {
    const goalId = input.createdGoalId;
    if (!goalId || submitInFlightRef.current) {
      return;
    }
    const amount = input.effectiveInitialContribution;
    if (amount <= 0) {
      input.setShowTransferModal(false);
      input.setFormError(null);
      input.setCreatedGoalId?.(null);
      input.setShowSuccessModal(true);
      return;
    }
    submitInFlightRef.current = true;
    setIsSubmitting(true);
    try {
      await runBankTransferContribution(input, goalId, amount, {
        isMounted: () => mountedRef.current,
        requestPinProof: requestProof,
      });
    } finally {
      submitInFlightRef.current = false;
      if (mountedRef.current) setIsSubmitting(false);
    }
  };

  const handleAuthorizeSavingsCard = async () => {
    if (authorizationInFlightRef.current) {
      return;
    }

    authorizationInFlightRef.current = true;
    setIsAuthorizingCard(true);
    const context = contextRef.current;
    await runSavingsCardAuthorization(input, () => context.active).finally(
      () => {
        authorizationInFlightRef.current = false;
        if (mountedRef.current) setIsAuthorizingCard(false);
      }
    );
  };

  const handleCopyFundingAccount = async () => {
    if (!input.fundingAccount) {
      return;
    }
    const copied = await setClipboardString(
      input.fundingAccount.account_number
    );
    showAppAlert({
      title: copied ? 'Copied' : 'Unable to copy',
      message: copied
        ? 'Account number copied to clipboard.'
        : 'Unable to copy account number.',
      variant: copied ? 'success' : 'error',
    });
  };

  return {
    goToWallet: () => {
      const goal = walletGoal.current;
      const params =
        goal && goal.merchant === merchant
          ? { action: 'savings', savingsGoalId: goal.id }
          : { action: 'savings' };
      return router.replace({ pathname: '/wallet', params });
    },
    handleAuthorizeSavingsCard,
    handleCopyFundingAccount,
    isAuthorizingCard,
    isSubmitting,
    pinSheetProps,
    submitBankTransferContribution,
    openWalletFundingScreen: () => {
      // Fund enough for the first contribution, but never send Paystack below the provider minimum.
      const maxNeeded = Math.max(
        input.requiredTopUpAmount,
        input.contributionValue
      );
      const requiredAmount = Math.max(
        WALLET_TOP_UP_MIN_AMOUNT,
        Math.ceil(maxNeeded)
      );

      input.setShowTransferModal(false);
      return router.push({
        pathname: '/wallet',
        params: {
          action: 'fund',
          requiredAmount: String(requiredAmount),
          returnTo: getSavingsStartReturnTo(input.santaTargetPercent),
        },
      });
    },
    submitSavingsGoal,
  };
}
