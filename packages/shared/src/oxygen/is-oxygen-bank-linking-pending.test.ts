import { describe, expect, it } from 'vitest';
import { isOxygenBankLinkingPending } from './is-oxygen-bank-linking-pending';

describe('isOxygenBankLinkingPending', () => {
  it('returns true when identity is complete, eligibility is pending without progress, and bank_status is NOT_DONE', () => {
    expect(
      isOxygenBankLinkingPending({
        identityComplete: true,
        eligible: false,
        eligibilityStatus: 'pending',
        eligibilityProgress: undefined,
        bankStatus: 'NOT_DONE',
      })
    ).toBe(true);
  });

  it('returns false when identity prerequisites are incomplete', () => {
    expect(
      isOxygenBankLinkingPending({
        identityComplete: false,
        eligible: false,
        eligibilityStatus: 'pending',
        bankStatus: 'NOT_DONE',
      })
    ).toBe(false);
  });

  it('returns false when already eligible or status is not pending', () => {
    expect(
      isOxygenBankLinkingPending({
        identityComplete: true,
        eligible: true,
        eligibilityStatus: 'pending',
        bankStatus: 'NOT_DONE',
      })
    ).toBe(false);
    expect(
      isOxygenBankLinkingPending({
        identityComplete: true,
        eligible: false,
        eligibilityStatus: 'failed',
        bankStatus: 'NOT_DONE',
      })
    ).toBe(false);
  });

  it('returns false when specific progress is reported or bank_status is not NOT_DONE', () => {
    expect(
      isOxygenBankLinkingPending({
        identityComplete: true,
        eligible: false,
        eligibilityStatus: 'pending',
        eligibilityProgress: 'bank_statement',
        bankStatus: 'NOT_DONE',
      })
    ).toBe(false);
    expect(
      isOxygenBankLinkingPending({
        identityComplete: true,
        eligible: false,
        eligibilityStatus: 'pending',
        bankStatus: 'DONE',
      })
    ).toBe(false);
  });
});
