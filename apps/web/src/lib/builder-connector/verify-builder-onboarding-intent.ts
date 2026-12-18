import { createOnboardingProof } from './onboarding-proof-core';

export function verifyBuilderOnboardingIntent(token: string, key: string) {
  return createOnboardingProof().verify('intent', token, key);
}
