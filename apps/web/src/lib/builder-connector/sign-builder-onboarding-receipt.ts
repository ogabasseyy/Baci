import {
  createOnboardingProof,
  type OnboardingReceipt,
} from './onboarding-proof-core.ts';

export function signBuilderOnboardingReceipt(
  claims: OnboardingReceipt,
  key: string
) {
  return createOnboardingProof().sign('receipt', claims, key);
}
