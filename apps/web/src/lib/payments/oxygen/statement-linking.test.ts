import { describe, expect, it } from 'vitest';
import {
  oxygenInvalidStatementResponseRejection,
  oxygenStatementLinkSentRejection,
} from './statement-linking';

describe('oxygenStatementLinkSentRejection', () => {
  it('matches eligibility 400 rejection indicating bank statement linking instructions were emailed', () => {
    expect(
      oxygenStatementLinkSentRejection({
        operation: 'eligibility',
        httpStatus: 400,
        outcome: 'rejected',
        providerMessage:
          'We have sent the account linking details to link your account to your email.',
      })
    ).toBe(true);
  });

  it('ignores non-matching operations, statuses, outcomes, or messages', () => {
    expect(
      oxygenStatementLinkSentRejection({
        operation: 'selfie',
        httpStatus: 400,
        outcome: 'rejected',
        providerMessage:
          'We have sent the account linking details to link your account to your email.',
      })
    ).toBe(false);
    expect(
      oxygenStatementLinkSentRejection({
        operation: 'eligibility',
        httpStatus: 500,
        outcome: 'rejected',
        providerMessage:
          'We have sent the account linking details to link your account to your email',
      })
    ).toBe(false);
    expect(
      oxygenStatementLinkSentRejection({
        operation: 'eligibility',
        httpStatus: 400,
        outcome: 'rejected',
        providerMessage: 'BVN already exists',
      })
    ).toBe(false);
  });
});

describe('oxygenInvalidStatementResponseRejection', () => {
  it('matches eligibility 400 rejection when Oxygen receives an invalid statement response', () => {
    expect(
      oxygenInvalidStatementResponseRejection({
        operation: 'eligibility',
        httpStatus: 400,
        outcome: 'rejected',
        providerMessage: 'Invalid statement response received',
      })
    ).toBe(true);
    expect(
      oxygenInvalidStatementResponseRejection({
        operation: 'eligibility',
        httpStatus: 400,
        outcome: 'rejected',
        providerMessage: '  INVALID STATEMENT RESPONSE RECEIVED.  ',
      })
    ).toBe(true);
  });

  it('ignores non-matching operations, statuses, outcomes, or messages', () => {
    expect(
      oxygenInvalidStatementResponseRejection({
        operation: 'book',
        httpStatus: 400,
        outcome: 'rejected',
        providerMessage: 'Invalid statement response received',
      })
    ).toBe(false);
    expect(
      oxygenInvalidStatementResponseRejection({
        operation: 'eligibility',
        httpStatus: 500,
        outcome: 'rejected',
        providerMessage: 'Invalid statement response received',
      })
    ).toBe(false);
    expect(
      oxygenInvalidStatementResponseRejection({
        operation: 'eligibility',
        httpStatus: 400,
        outcome: 'rejected',
        providerMessage: 'Retry with another bank details',
      })
    ).toBe(false);
  });
});
