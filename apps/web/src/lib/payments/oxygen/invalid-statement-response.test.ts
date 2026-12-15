import { describe, expect, it } from 'vitest';
import { oxygenInvalidStatementResponseRejection } from './invalid-statement-response';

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
