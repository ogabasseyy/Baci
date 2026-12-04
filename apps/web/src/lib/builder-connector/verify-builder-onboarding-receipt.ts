import { createOnboardingProof } from './onboarding-proof-core.ts';

export function verifyBuilderOnboardingReceipt(token: string, key: string) {
  return createOnboardingProof().verify('receipt', token, key);
}
