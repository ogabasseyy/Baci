import { expect, it } from 'vitest';
import { oxygenVerificationDescription } from './oxygen-verification-description';

const base = {
  selfie: false,
  queuedNin: false,
  retryStatus: false,
  ninPending: false,
  bankPending: false,
  checking: false,
  identityComplete: true,
  selfieConfirmed: false,
  bvnDone: true,
  eligibilityFailed: false,
  bankStatementEmailPending: false,
  review: false,
};

it('avoids email instructions when pending bank linking', () => {
  const copy = oxygenVerificationDescription({
    ...base,
    bankStatementEmailPending: true,
  });
  expect(copy).not.toMatch(/spam or junk/i);
  expect(copy).not.toMatch(/bank-statement linking instructions/i);
  expect(copy).toMatch(/refresh your status/i);
});

it('does not imply an email when bank_statement progress still shows bank NOT_DONE', () => {
  const copy = oxygenVerificationDescription({
    ...base,
    bankStatementAwaitingConfirmation: true,
  });
  expect(copy).toMatch(/bank statement is not confirmed yet/i);
  expect(copy).not.toMatch(/spam or junk/i);
});

it('keeps checking and review descriptions when bank linking is not pending', () => {
  expect(oxygenVerificationDescription({ ...base, checking: true })).toBe(
    'We’re checking your available payment options with Oxygen.'
  );
  expect(oxygenVerificationDescription({ ...base })).toBe(
    'We’re checking your available payment options with Oxygen.'
  );
  expect(oxygenVerificationDescription({ ...base, review: true })).toBe(
    'Oxygen is still processing your check. Your details are saved, and you can check again when you’re ready.'
  );
});

it('shows redacted eligibility failure explanations instead of generic copy while keeping mismatch guidance', () => {
  expect(
    oxygenVerificationDescription({
      ...base,
      eligibilityFailed: true,
      eligibilityFailureExplanation:
        'Bank statement must cover at least 3 months.',
    })
  ).toBe(
    'Bank statement must cover at least 3 months. Try again, or contact support for help. Your progress is saved.'
  );

  expect(
    oxygenVerificationDescription({
      ...base,
      eligibilityFailed: true,
      eligibilityFailureReason: 'financial_details_mismatch',
      eligibilityFailureExplanation: 'Ignored when mismatch reason is set',
    })
  ).toMatch(/contact your bank/i);

  expect(
    oxygenVerificationDescription({
      ...base,
      eligibilityFailed: true,
    })
  ).toBe(
    'Oxygen couldn’t complete the check. Try again, or contact support for help. Your progress is saved.'
  );
});
