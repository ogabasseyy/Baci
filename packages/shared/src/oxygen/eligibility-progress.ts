import { z } from 'zod';

export const oxygenEligibilityProgressSchema = z.enum([
  'bank_statement',
  'credit_score',
  'eligibility_review',
]);
export type OxygenEligibilityProgress = z.infer<
  typeof oxygenEligibilityProgressSchema
>;

export const oxygenEligibilityProgressLabels: Record<
  OxygenEligibilityProgress,
  string
> = {
  bank_statement: 'Oxygen is checking your bank statement',
  credit_score: 'Oxygen is checking your credit score',
  eligibility_review: 'Oxygen is reviewing your eligibility',
};

export const oxygenPendingBankLinkingCopy = {
  heading: 'Bank confirmation is pending',
  description:
    'Oxygen hasn’t confirmed your bank statement yet. Check for an update to refresh your status.',
} as const;
export const oxygenBankStatementUnconfirmedDescription =
  'Your bank statement is not confirmed yet. Check for an update in a moment.';
export const oxygenEligibilityProgressHeader = 'x-oxygen-eligibility-progress';

// A saved bank flag is not a provider rejection reason or proof of email delivery.
export const oxygenUnconfirmedBankRecovery =
  'Your bank account was not confirmed at the last check. Try again to re-check your bank statement or choose another payment method. Your progress is saved.';
export function oxygenNeedsDifferentBank(explanation?: string) {
  return /^retry with another bank details?[.!]?$/i.test(
    explanation?.trim().replace(/\s+/g, ' ') ?? ''
  );
}
export const oxygenDifferentBankMessage =
  'Oxygen couldn’t qualify this bank account. A different account may be needed. Choose another payment method or contact support before starting a new application.';
