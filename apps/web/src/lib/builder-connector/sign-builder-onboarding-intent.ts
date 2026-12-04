import {
  createOnboardingProof,
  type OnboardingIntent,
} from './onboarding-proof-core';

export function signBuilderOnboardingIntent(
  claims: OnboardingIntent,
  key: string
) {
  return createOnboardingProof().sign('intent', claims, key);
}
