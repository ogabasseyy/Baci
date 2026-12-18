import type { WalletReturnHref } from '@/lib/sanitize-wallet-return-to';
import { SANTA_TARGETS } from '@/schemas/santa-savings';
import { TERMS_REQUIRED_MESSAGE } from './savings-terms-acceptance';
import type {
  SavingsProductChoice,
  SavingsSourceMode,
} from './start-savings.types';
import { PRIMARY_HEAD_START_ABOVE_TARGET_MESSAGE } from './start-savings-wallet-balance';

export {
  applyStartSavingsProductSelection,
  getSavingsVariantOptions,
  hasSelectableVariants,
  isSavingsVariantSelectable,
  toProductChoice,
  toSelectedProductChoice,
} from './start-savings-product-choice';

type ErrorWithCode = Error & { code?: string };
export const INSUFFICIENT_WALLET_ERROR_CODE = 'INSUFFICIENT_WALLET_BALANCE';
const INSUFFICIENT_WALLET_MESSAGE_PATTERN =
  /\binsufficient\s+wallet(?:\s+(?:balance|funds?))?\b/i;

type SavingsProviderCapabilities = {
  supportsInitialContributionWithAutoDebit: boolean;
};

// Provider keys map to savings setup capabilities. When another provider is
// supported, add it here and set supportsInitialContributionWithAutoDebit to
// match whether mandate setup can also collect the initial contribution.
const PROVIDER_CAPABILITIES: Record<string, SavingsProviderCapabilities> = {
  paystack: { supportsInitialContributionWithAutoDebit: false },
};

function isErrorWithCode(error: unknown): error is ErrorWithCode {
  return (
    error instanceof Error &&
    typeof (error as { code?: unknown }).code === 'string'
  );
}

export function readParam(value?: string | string[]) {
  return Array.isArray(value) ? value[0] : value;
}

export function getSavingsStartReturnTo(
  santaTargetPercent?: number
): WalletReturnHref {
  if (santaTargetPercent === undefined) return '/wallet/savings/start';
  const target = SANTA_TARGETS.find((value) => value === santaTargetPercent);
  return target
    ? `/wallet/savings/start?santaTarget=${target}`
    : '/wallet/savings/santa';
}

export function getErrorMessage(error: unknown, fallback: string) {
  return error instanceof Error ? error.message : fallback;
}

const GOAL_IDEMPOTENCY_MISMATCH_PATTERN =
  /\bmismatched_goal_idempotency_payload\b/;

const PAST_START_DATE_KEY_CONFLICT = 'SAVINGS_START_DATE_IN_PAST_KEY_CONFLICT';

export function isGoalIdempotencyMismatchError(error: unknown) {
  return (
    (isErrorWithCode(error) && error.code === PAST_START_DATE_KEY_CONFLICT) ||
    GOAL_IDEMPOTENCY_MISMATCH_PATTERN.test(getErrorMessage(error, ''))
  );
}

export function isPastSavingsStartDateError(error: unknown): error is Error {
  return (
    isErrorWithCode(error) &&
    (error.code === 'SAVINGS_START_DATE_IN_PAST' ||
      error.code === PAST_START_DATE_KEY_CONFLICT)
  );
}

// Prefer backend error codes; the message fallback is intentionally narrow for
// older/provider errors until all savings errors are normalized to codes.
export function isInsufficientWalletError(error: unknown) {
  if (isErrorWithCode(error)) {
    return error.code === INSUFFICIENT_WALLET_ERROR_CODE;
  }
  return INSUFFICIENT_WALLET_MESSAGE_PATTERN.test(getErrorMessage(error, ''));
}

function supportsInitialContributionWithAutoDebit(paymentProvider: string) {
  return (
    PROVIDER_CAPABILITIES[paymentProvider]
      ?.supportsInitialContributionWithAutoDebit ?? false
  );
}

/**
 * Refuses a regular contribution bigger than the whole target: a ₦250,000
 * phone can never need ₦82,000,000 a day. Shown as the customer types and
 * enforced again on continue.
 */
export function contributionAboveTargetMessage(
  contributionValue: number,
  targetValue: number
) {
  if (
    !Number.isFinite(contributionValue) ||
    !Number.isFinite(targetValue) ||
    targetValue <= 0 ||
    contributionValue <= targetValue
  ) {
    return null;
  }
  return 'Each saving can’t be more than the phone’s price. Try a smaller amount.';
}

/** One wording for every head-start-above-target refusal. */
export const HEAD_START_ABOVE_TARGET_MESSAGE =
  PRIMARY_HEAD_START_ABOVE_TARGET_MESSAGE;

export function validateStartSavingsForm({
  acceptsNonWithdrawableTerms,
  contributionValue,
  initialContributionEnabled,
  initialContributionValue,
  paymentProvider,
  selectedProduct,
  sourceMode,
  targetValue,
}: {
  acceptsNonWithdrawableTerms: boolean;
  contributionValue: number;
  initialContributionEnabled: boolean;
  initialContributionValue: number;
  paymentProvider: string;
  selectedProduct: SavingsProductChoice | null;
  sourceMode: SavingsSourceMode;
  targetValue: number;
}) {
  if (!selectedProduct) {
    return 'Select the product you want to save for.';
  }
  if (
    selectedProduct.requiresVariantSelection !== false ||
    (selectedProduct.variantId !== null &&
      (typeof selectedProduct.variantId !== 'string' ||
        !selectedProduct.variantId.trim()))
  ) {
    return 'Select the exact device variant you want to save for.';
  }
  if (!Number.isFinite(targetValue) || targetValue <= 0) {
    return 'Enter a valid target amount.';
  }
  if (!Number.isFinite(contributionValue) || contributionValue <= 0) {
    return 'Enter a valid contribution amount.';
  }
  const contributionRefusal = contributionAboveTargetMessage(
    contributionValue,
    targetValue
  );
  if (contributionRefusal) {
    return contributionRefusal;
  }
  if (initialContributionEnabled && initialContributionValue <= 0) {
    return 'Enter your initial contribution amount.';
  }
  if (
    initialContributionEnabled &&
    targetValue > 0 &&
    initialContributionValue > targetValue
  ) {
    return HEAD_START_ABOVE_TARGET_MESSAGE;
  }
  // Provider capability: Paystack auto-debit setup creates the mandate first;
  // providers must opt in before combining mandate setup and upfront funding.
  if (
    sourceMode === 'auto_debit' &&
    initialContributionEnabled &&
    !supportsInitialContributionWithAutoDebit(paymentProvider)
  ) {
    return 'Initial contributions are only supported with manual debit for now.';
  }
  if (!acceptsNonWithdrawableTerms) {
    return TERMS_REQUIRED_MESSAGE;
  }
  return null;
}
