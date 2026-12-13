import {
  createOnboardingProof,
  type OnboardingReceipt,
} from './onboarding-proof-core';

export function signBuilderOnboardingReceipt(
  claims: OnboardingReceipt,
  key: string
) {
  return createOnboardingProof().sign('receipt', claims, key);
}
