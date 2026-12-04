import {
  createOnboardingProof,
  type OnboardingIntent,
} from './onboarding-proof-core.ts';

export function signBuilderOnboardingIntent(
  claims: OnboardingIntent,
  key: string
) {
  return createOnboardingProof().sign('intent', claims, key);
}
