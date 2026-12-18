import { describe, expect, it } from 'vitest';
import {
  oxygenBankStatementUnconfirmedDescription,
  oxygenNeedsDifferentBank,
  oxygenPendingBankLinkingCopy,
  oxygenUnconfirmedBankRecovery,
} from './eligibility-progress';

describe('oxygenNeedsDifferentBank', () => {
  it.each([
    'Retry with another bank details',
    '  RETRY  with\tanother\n bank details.  ',
    'Retry with another bank detail!',
    'Retry with another bank details!',
  ])('recognizes the complete bank rejection %j', (reason) => {
    expect(oxygenNeedsDifferentBank(reason)).toBe(true);
  });
  it.each([
    undefined,
    '',
    '  ',
    'Retry with another bank',
    'Retry with the same bank details',
    'Do not retry with another bank details',
    'Retry with another bank details after linking',
    'Oxygen is checking your bank statement',
    'Your financial details do not match',
  ])('keeps ordinary recovery for %j', (reason) => {
    expect(oxygenNeedsDifferentBank(reason)).toBe(false);
  });
});
it('does not imply an email was sent from bank status alone', () => {
  for (const message of [
    oxygenBankStatementUnconfirmedDescription,
    oxygenPendingBankLinkingCopy.description,
    oxygenPendingBankLinkingCopy.heading,
    oxygenUnconfirmedBankRecovery,
  ]) {
    expect(message).not.toMatch(/email|inbox|spam|junk/i);
  }
});
