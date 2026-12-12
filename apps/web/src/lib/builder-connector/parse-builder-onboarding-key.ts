export function parseBuilderOnboardingKey(key: string): Buffer {
  const bytes = Buffer.from(key, 'base64url');
  if (
    key.length !== 43 ||
    bytes.length !== 32 ||
    bytes.toString('base64url') !== key
  ) {
    throw new Error('Invalid builder onboarding signing key');
  }
  return bytes;
}
