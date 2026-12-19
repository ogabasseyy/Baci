import { Redirect, router } from 'expo-router';
import { useWalletFundingAccountController } from '@/components/wallet/use-wallet-funding-account-controller';
import { useWalletRouteActionSetup } from '@/components/wallet/use-wallet-route-action-setup';
import { WalletScreenView } from '@/components/wallet/WalletScreenView';
import {
  useCreateWalletFundingAccount,
  useRedeemPoints,
  useWallet,
} from '@/hooks/use-wallet';
import { useMerchantPaymentSettings } from '@/hooks/useMerchantPaymentSettings';
import { normalizeWalletFundAmountParam } from '@/lib/normalize-wallet-fund-amount-param';
import { sanitizeWalletReturnTo } from '@/lib/sanitize-wallet-return-to';
import { createOpenSavingsShortfallFunding } from './open-savings-shortfall-funding';
import { SampleInterestPreview } from './SampleInterestPreview';
import { WalletPinSheet } from './savings/WalletPinSheet';
import { useWalletAppearance } from './use-wallet-appearance';
import { useWalletFundRedeemPanels } from './use-wallet-fund-redeem-panels';
import { useWalletSavedCards } from './use-wallet-saved-cards';
import { useWalletSavingsAmount } from './use-wallet-savings-amount';
import { useWalletSavingsController } from './use-wallet-savings-controller';
import { useWalletSavingsGoalDisplay } from './use-wallet-savings-goal-display';
import { useWalletSavingsRefs } from './use-wallet-savings-refs';
import { useWalletSavingsSheetState } from './use-wallet-savings-sheet-state';
import { useWalletScreenCustomer } from './use-wallet-screen-customer';
import { walletPurchaseProps } from './wallet-purchase-props';
import {
  deriveWalletDisplayData,
  getWalletLoadingMessage,
  sanitizeWalletFundAmount,
} from './wallet-screen.helpers';
import type { WalletScreenProps } from './wallet-screen.types';
import { createSavingsGoalContentHandlers } from './wallet-screen-savings-goal-handlers';
export function WalletScreen({
  action,
  intent,
  presentation = 'stack',
  requiredAmount,
  returnTo,
  savingsAmount,
  savingsGoalId,
}: WalletScreenProps = {}) {
  const { colors, scrollContentStyle } = useWalletAppearance(presentation);
  const routeAction = Array.isArray(action) ? action[0] : action;
  const routeRequiredAmount = normalizeWalletFundAmountParam(requiredAmount);
  const walletReturnTo = sanitizeWalletReturnTo(returnTo);
  const {
    activeMerchantId,
    activeMerchantSlug,
    authLoading,
    customer,
    hasMerchantContext,
    redirectTo,
    updateProfile,
    user,
  } = useWalletScreenCustomer();
  const { data, dataUpdatedAt, isError, isLoading, refetch, isRefetching } =
    useWallet({ cachePolicy: 'display' });
  const {
    data: paymentSettings,
    isError: isPaymentSettingsError,
    isPending: isPaymentSettingsQueryPending,
  } = useMerchantPaymentSettings();
  const redeemMutation = useRedeemPoints();
  const createFundingAccountMutation = useCreateWalletFundingAccount();
  const {
    fundAmount,
    fundReturnTo,
    handleFundWallet,
    handleRedeemPoints,
    isFundPending,
    redeemPoints,
    resetFundPanel,
    resetRedeemPanel,
    setFundAmount,
    setFundReturnTo,
    setIsFundPending,
    setRedeemPoints,
    setShowFundPanel,
    setShowRedeemPanel,
    showFundPanel,
    showRedeemPanel,
  } = useWalletFundRedeemPanels({
    activeMerchantId,
    activeMerchantSlug,
    customer,
    redeemPointsMutation: redeemMutation.mutateAsync,
    refetchWalletBalance: refetch,
    routeAction,
    routeRequiredAmount,
    user,
    walletReturnTo,
  });
  const [savingsContributionAmount, setSavingsContributionAmount] =
    useWalletSavingsAmount(routeAction, savingsAmount);
  const {
    goalPin,
    isAddingSavingsContribution,
    setIsAddingSavingsContribution,
    setShowSavingsProgressModal,
    showSavingsProgressModal,
  } = useWalletSavingsSheetState(routeAction, savingsGoalId);
  const savingsRefs = useWalletSavingsRefs();
  const hasSavedCards = useWalletSavedCards(customer?.id, activeMerchantId);
  const {
    canCreateFundingAccount,
    createFundingAccountUnavailableMessage,
    needsPhone,
    onCreateFundingAccount: handleCreateFundingAccount,
    onSubmitPhone: handleSubmitPhone,
  } = useWalletFundingAccountController({
    activeMerchantId,
    activeMerchantSlug,
    createFundingAccount: createFundingAccountMutation.mutateAsync,
    customerId: customer?.id,
    customerPhone: customer?.phone,
    isPaymentSettingsError,
    isPaymentSettingsPending: isPaymentSettingsQueryPending,
    paymentSettings,
    setShowFundPanel,
    updateProfile,
  });
  const isWalletFundingSessionReady = useWalletRouteActionSetup({
    bankTransfer: {
      canCreateFundingAccount,
      createFundingAccount: handleCreateFundingAccount,
      hasFundingAccount: Boolean(data?.wallet?.funding_account),
      hasWalletData: Boolean(data),
      isCreating: createFundingAccountMutation.isPending,
      needsPhone,
    },
    customerId: customer?.id,
    routeAction,
    routeSavingsGoalId: goalPin.routeGoalId,
    routeIntentId: Array.isArray(intent) ? intent[0] : intent,
    routeRequiredAmount,
    setFundAmount,
    setFundReturnTo,
    setShowFundPanel,
    setShowRedeemPanel,
    setShowSavingsProgressModal,
    walletReturnTo,
  });
  const { display, missingRequestedGoal, selectedGoal, onGoalCancelled } =
    useWalletSavingsGoalDisplay({
      wallet: data?.wallet,
      merchantId: activeMerchantId,
      ownerId: customer?.id ?? user?.id ?? '',
      showFundPanel,
      scopeKey: `${user?.id ?? ''}:${activeMerchantId ?? ''}`,
      refetch,
      routeAction,
      goalPin,
    });
  const {
    walletContentSavingsProps,
    handleAddSavingsContribution,
    handleFundSavingsWallet,
    handleOpenSavings,
    pinSheetProps,
  } = useWalletSavingsController({
    userId: user?.id,
    walletUpdatedAt: dataUpdatedAt,
    activeMerchantId,
    activeMerchantSlug,
    goal: selectedGoal,
    ...savingsRefs,
    onAddMoney: createOpenSavingsShortfallFunding({
      setFundReturnTo,
      setShowFundPanel,
      setShowSavingsProgressModal,
    }),
    primaryReady: display?.savingsPrimary ?? false,
    refetchWallet: refetch,
    savingsContributionAmount,
    legacyBalance: display?.legacyBalance,
    walletBalance: display?.walletBalance ?? 0,
    walletTopUp: { customer, user, setIsFundPending },
    setIsAddingSavingsContribution,
    setShowSavingsProgressModal,
    setSavingsContributionAmount,
  });
  if (authLoading) {
    return <WalletScreenView colors={colors} presentation={presentation} />;
  }
  if (redirectTo) {
    return <Redirect href={redirectTo} />;
  }
  if (
    !user ||
    !hasMerchantContext ||
    isLoading ||
    !data ||
    missingRequestedGoal
  ) {
    return (
      <WalletScreenView
        colors={colors}
        savingsGoalUnavailable={missingRequestedGoal && !isRefetching}
        loadingMessage={getWalletLoadingMessage({
          hasMerchantContext,
          hasWalletData: Boolean(data),
          isError,
          isLoading,
          user,
        })}
        onRecoverSavings={() => setShowSavingsProgressModal(false)}
        onRetry={refetch}
        presentation={presentation}
      />
    );
  }
  const {
    activeSavingsGoal,
    earningsAvailable,
    earningsBalance,
    fundingAccount,
    savingsBalance,
    showQuickSave,
    walletBalance,
    totalBalance,
  } = display ?? deriveWalletDisplayData(data.wallet, goalPin.goalId);
  return (
    <>
      <WalletScreenView
        colors={colors}
        presentation={presentation}
        walletContentProps={{
          walletUserId: user?.id,
          activeSavingsGoal,
          hasSavedCards,
          canCreateFundingAccount,
          contentContainerStyle: scrollContentStyle,
          createFundingAccountUnavailableMessage,
          customerId: customer?.id,
          merchantId: activeMerchantId,
          canResolveCreditBaseline: isWalletFundingSessionReady,
          earningsAvailable,
          earningsBalance,
          fundAmount,
          fundReturnTo,
          fundingAccount,
          isAddingSavingsContribution,
          ...walletContentSavingsProps,
          onGoalCancelled,
          isCreatingFundingAccount: createFundingAccountMutation.isPending,
          isFundPending,
          isRedeemPending: redeemMutation.isPending,
          isRefetching,
          loyaltyPoints: data.wallet.loyalty_points,
          needsPhone,
          primarySetupRequired: data.wallet.primary_pending === true,
          primaryReady: display?.primaryReady ?? false,
          ...walletPurchaseProps(display),
          onAddSavingsContribution: handleAddSavingsContribution,
          ...createSavingsGoalContentHandlers({
            activeMerchantId,
            activeMerchantSlug,
            goal: activeSavingsGoal,
            refetchWallet: refetch,
          }),
          onChangeSavingsContributionAmount: (value) =>
            setSavingsContributionAmount(sanitizeWalletFundAmount(value)),
          onChangeFundAmount: (value) =>
            setFundAmount(sanitizeWalletFundAmount(value)),
          onCreateFundingAccount: handleCreateFundingAccount,
          onChangeRedeemPoints: setRedeemPoints,
          onCloseSavingsProgress: () => setShowSavingsProgressModal(false),
          onConfirmFund: handleFundWallet,
          onConfirmRedeem: handleRedeemPoints,
          onFundSavingsWallet: handleFundSavingsWallet,
          onManageCards: () => router.push('/wallet/manage-cards'),
          onOpenFundPanel: () => setShowFundPanel(true),
          onOpenRedeemPanel: () => setShowRedeemPanel(true),
          onQuickSave: handleOpenSavings,
          onRefresh: refetch,
          onResetFund: resetFundPanel,
          onResetRedeem: resetRedeemPanel,
          onStartSavings: handleOpenSavings,
          onSubmitPhone: handleSubmitPhone,
          pinPrompt: <WalletPinSheet colors={colors} {...pinSheetProps} />,
          redeemPoints,
          savingsContributionAmount,
          savingsBalance,
          walletBalance,
          showSavingsProgress: showSavingsProgressModal,
          showQuickSave,
          showFundPanel,
          showRedeemPanel,
          totalBalance,
          transactions: data.transactions,
        }}
      />
      <SampleInterestPreview
        colors={colors}
        goal={activeSavingsGoal}
        ownerId={customer?.id ?? user.id}
        presentation={presentation}
      />
    </>
  );
}
