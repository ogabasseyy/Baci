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

it('instructs the customer to check email and spam/junk when pending bank linking', () => {
  const copy = oxygenVerificationDescription({
    ...base,
    bankStatementEmailPending: true,
  });
  expect(copy).toMatch(/spam or junk/i);
  expect(copy).toMatch(/bank-statement linking instructions/i);
  expect(copy).toMatch(/refresh your status/i);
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
