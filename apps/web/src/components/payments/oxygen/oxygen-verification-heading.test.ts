import { expect, it } from 'vitest';
import { oxygenVerificationHeading } from './oxygen-verification-heading';

const initial = {
  selfie: false,
  ninPending: false,
  bankPending: false,
  review: false,
  checking: true,
  identityComplete: false,
  bvnDone: false,
  eligibilityFailed: false,
};
it('names each confirmed workflow phase rather than a generic loading message', () => {
  expect(oxygenVerificationHeading(initial)).toBe('Checking your BVN');
  expect(oxygenVerificationHeading({ ...initial, bvnDone: true })).toBe(
    'Opening face verification'
  );
  expect(
    oxygenVerificationHeading({ ...initial, identityComplete: true })
  ).toBe('Checking your payment options');
  expect(oxygenVerificationHeading({ ...initial, ninPending: true })).toBe(
    'Validating your NIN'
  );
  expect(oxygenVerificationHeading({ ...initial, bankPending: true })).toBe(
    'Confirming your bank details'
  );
  expect(
    oxygenVerificationHeading({ ...initial, ninPending: true, review: true })
  ).toBe('NIN confirmation is still pending');
});

it('keeps the confirmed selfie return in identity loading until the saved checks catch up', () => {
  expect(oxygenVerificationHeading({ ...initial, selfieConfirmed: true })).toBe(
    'Confirming your identity'
  );
  expect(
    oxygenVerificationHeading({
      ...initial,
      selfieConfirmed: true,
      identityComplete: true,
    })
  ).toBe('Checking your payment options');
});

it('does not claim NIN validation while attempt status is unavailable', () => {
  const state = {
    selfie: false,
    ninPending: true,
    retryStatus: true,
    bankPending: false,
    review: false,
    checking: false,
    identityComplete: true,
    bvnDone: true,
    eligibilityFailed: false,
  };
  expect(oxygenVerificationHeading(state)).toBe(
    'We couldn’t confirm your identity check'
  );
  expect(oxygenVerificationHeading({ ...state, checking: true })).toBe(
    'Checking verification status'
  );
});

it('shows email guidance heading when bank statement linking is pending without a specific progress stage', () => {
  const pendingBank = {
    ...initial,
    checking: false,
    identityComplete: true,
    bvnDone: true,
    bankStatementEmailPending: true,
  };
  expect(oxygenVerificationHeading(pendingBank)).toBe(
    'Check your email from Oxygen'
  );
  expect(oxygenVerificationHeading({ ...pendingBank, review: true })).toBe(
    'Check your email from Oxygen'
  );
  expect(oxygenVerificationHeading({ ...pendingBank, checking: true })).toBe(
    'Checking your payment options'
  );
  expect(
    oxygenVerificationHeading({
      ...pendingBank,
      eligibilityProgress: 'credit_score',
    })
  ).toBe('Oxygen is checking your credit score');
});
