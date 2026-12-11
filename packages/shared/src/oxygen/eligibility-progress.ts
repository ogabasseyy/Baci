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
