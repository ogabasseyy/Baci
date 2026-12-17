import {
  isOxygenBankLinkingPending,
  isOxygenBankStatementAwaitingConfirmation,
  type OxygenRuntimeSnapshot,
  oxygenEligibilityProgressLabels,
  oxygenPendingBankLinkingCopy,
} from '@baci/shared/oxygen';
import { View } from 'react-native';
import { bankLinkingGuidance } from './bank-linking-guidance';
import { OxygenStatusCard } from './OxygenStatusCard';
import { OxygenVerificationProgress } from './OxygenVerificationProgress';
import { OxygenAction } from './oxygen-presentation';

export function OxygenEligibilityState({
  status,
  eligible,
  failureReason,
  failureExplanation,
  progress,
  identityComplete = true,
  bankStatus,
  delayed,
  disabled,
  hasError,
  onRetry,
  onViewOrders,
}: {
  status?: OxygenRuntimeSnapshot['state']['eligibilityStatus'];
  eligible?: boolean;
  failureReason?: OxygenRuntimeSnapshot['state']['eligibilityFailureReason'];
  failureExplanation?: OxygenRuntimeSnapshot['state']['eligibilityFailureExplanation'];
  progress?: OxygenRuntimeSnapshot['state']['eligibilityProgress'];
  identityComplete?: boolean;
  bankStatus?: NonNullable<
    OxygenRuntimeSnapshot['state']['kyc']
  >['bank_status'];
  delayed: boolean;
  disabled: boolean;
  hasError: boolean;
  onRetry: () => void;
  onViewOrders: () => void;
}) {
  const title =
    status === 'pending' && progress
      ? oxygenEligibilityProgressLabels[progress]
      : undefined;
  const bankLinkingPending = isOxygenBankLinkingPending({
    identityComplete,
    eligible,
    eligibilityStatus: status,
    eligibilityProgress: progress,
    bankStatus,
  });
  const bankStatementAwaitingConfirmation =
    isOxygenBankStatementAwaitingConfirmation({
      identityComplete,
      eligible,
      eligibilityStatus: status,
      eligibilityProgress: progress,
      bankStatus,
    });
  const awaitingBank = bankLinkingPending || bankStatementAwaitingConfirmation;
  if (disabled || (status === 'pending' && !delayed && !awaitingBank)) {
    return <OxygenVerificationProgress operation="eligibility" title={title} />;
  }
  const declined = status === 'completed' && eligible === false;
  if (
    !awaitingBank &&
    !hasError &&
    status !== 'failed' &&
    !delayed &&
    !declined
  )
    return null;

  const unconfirmedBank =
    status === 'failed' &&
    identityComplete &&
    bankStatus === 'NOT_DONE' &&
    eligible === undefined &&
    !failureReason &&
    !failureExplanation;
  const showBankSteps = unconfirmedBank || awaitingBank;
  const mismatch = failureReason === 'financial_details_mismatch';
  const failed = status === 'failed' || hasError;
  return (
    <View style={{ gap: 16 }}>
      <OxygenStatusCard
        icon={failed || declined ? 'card-outline' : 'time-outline'}
        eyebrow="Oxygen verification"
        title={
          declined
            ? 'Oxygen couldn’t offer a payment plan'
            : unconfirmedBank
              ? 'Finish linking your bank'
              : failed && !awaitingBank
                ? 'We couldn’t complete the check'
                : bankLinkingPending
                  ? oxygenPendingBankLinkingCopy.heading
                  : (title ?? 'Oxygen is taking longer')
        }
        description={
          declined
            ? 'You can choose another payment method or contact support for help.'
            : showBankSteps
              ? unconfirmedBank
                ? `Your bank account was not confirmed at the last check. ${bankLinkingGuidance}`
                : bankStatementAwaitingConfirmation
                  ? `Your bank statement is not confirmed yet. ${bankLinkingGuidance}`
                  : bankLinkingGuidance
              : mismatch
                ? 'Oxygen says your financial details do not match. Please contact your bank to check and update your details, or contact support for help. Then try again.'
                : failed
                  ? failureExplanation
                    ? `${failureExplanation} Try again or contact support for help. Your progress is saved.`
                    : 'Your progress is saved. Try again or contact support for help.'
                  : 'Your verification is saved. You can check again when you’re ready.'
        }
      />
      <OxygenAction
        label={
          declined
            ? 'View my orders'
            : failed && !showBankSteps
              ? 'Try again'
              : 'Check for an update'
        }
        onPress={declined ? onViewOrders : onRetry}
      />
      {(failed || showBankSteps) && !declined && (
        <OxygenAction secondary label="View my orders" onPress={onViewOrders} />
      )}
    </View>
  );
}
