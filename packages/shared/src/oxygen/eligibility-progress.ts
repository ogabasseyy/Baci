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
  heading: 'Check your email from Oxygen',
  description:
    'Check your email (including your spam or junk folder) for Oxygen’s bank-statement linking instructions, complete those steps, then return here to refresh your status.',
} as const;

export const oxygenBankStatementUnconfirmedDescription =
  'Your bank statement is not confirmed yet. If you haven’t finished the bank-statement linking steps emailed by Oxygen (check your spam or junk folder too), complete them and check again.';

export const oxygenEligibilityProgressHeader = 'x-oxygen-eligibility-progress';

// A saved bank flag is not a provider rejection reason or proof of email delivery.
export const oxygenUnconfirmedBankRecovery =
  'Your bank account was not confirmed at the last check. Look for bank-linking instructions from Oxygen in your email, including spam or junk. If you already linked your account, try again. If you can’t find the email, contact support. Your progress is saved.';
