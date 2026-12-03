import { createHmac, timingSafeEqual } from 'node:crypto';

type Request = {
  state: string;
  clientId: string;
  enrollmentId: string;
  notBefore: number;
};
type Intent = Request & { authorizationUrl: string };
type Receipt = Request & { subject: string; email: string };
type Proofs = { intent: Intent; receipt: Receipt };
type Purpose = keyof Proofs;
type ProofLifetime = { issuedAt: number; expiresAt: number };

const version = 2;
// A receipt expires before the broker's ten-minute replay marker, including clock skew.
const lifetimeMs = { intent: 10 * 60_000, receipt: 5 * 60_000 };
const clockSkewMs = 30_000;
const maxTokenLength = 4096;
const base64url = /^[A-Za-z0-9_-]+$/;
const uuid = /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i;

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

function invalidProof(): never {
  throw new Error('Invalid builder onboarding proof');
}

function sign<P extends Purpose>(purpose: P, claims: Proofs[P], key: string) {
  const issuedAt = Date.now();
  const payload = Buffer.from(
    JSON.stringify({
      ...claims,
      purpose,
      version,
      issuedAt,
      expiresAt: issuedAt + lifetimeMs[purpose],
    })
  ).toString('base64url');
  const signature = createHmac('sha256', parseBuilderOnboardingKey(key))
    .update(payload)
    .digest('base64url');
  const token = `${payload}.${signature}`;
  verify(purpose, token, key);
  return token;
}

function validClaims<P extends Purpose>(
  purpose: P,
  claims: Record<string, unknown>
): claims is Record<string, unknown> & Proofs[P] {
  if (
    typeof claims.state !== 'string' ||
    claims.state.length < 32 ||
    claims.state.length > 128 ||
    !base64url.test(claims.state) ||
    typeof claims.enrollmentId !== 'string' ||
    !uuid.test(claims.enrollmentId) ||
    typeof claims.notBefore !== 'number' ||
    !Number.isSafeInteger(claims.notBefore) ||
    claims.notBefore <= 0
  ) {
    return false;
  }
  if (
    typeof claims.clientId !== 'string' ||
    !/^[\x21-\x7e]{1,256}$/.test(claims.clientId)
  ) {
    return false;
  }
  if (purpose === 'intent') {
    return (
      typeof claims.authorizationUrl === 'string' &&
      claims.authorizationUrl.startsWith('https://') &&
      claims.authorizationUrl.length <= 2048
    );
  }
  return (
    typeof claims.subject === 'string' &&
    uuid.test(claims.subject) &&
    typeof claims.email === 'string' &&
    /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(claims.email) &&
    claims.email.length <= 254
  );
}

function verify<P extends Purpose>(
  purpose: P,
  token: string,
  key: string
): Proofs[P] & ProofLifetime {
  if (token.length > maxTokenLength) invalidProof();
  const [payload, signature, extra] = token.split('.');
  if (
    !payload ||
    !base64url.test(payload) ||
    signature?.length !== 43 ||
    extra !== undefined
  ) {
    invalidProof();
  }
  const signatureBytes = Buffer.from(signature, 'base64url');
  if (signatureBytes.toString('base64url') !== signature) invalidProof();
  const expected = createHmac('sha256', parseBuilderOnboardingKey(key))
    .update(payload)
    .digest();
  if (!timingSafeEqual(signatureBytes, expected)) invalidProof();
  const claims: Record<string, unknown> | null = JSON.parse(
    Buffer.from(payload, 'base64url').toString('utf8')
  );
  const { issuedAt, expiresAt } = claims ?? {};
  const now = Date.now();
  if (
    !claims ||
    claims.version !== version ||
    claims.purpose !== purpose ||
    typeof issuedAt !== 'number' ||
    !Number.isSafeInteger(issuedAt) ||
    issuedAt > now + clockSkewMs ||
    typeof expiresAt !== 'number' ||
    !Number.isSafeInteger(expiresAt) ||
    expiresAt <= now ||
    expiresAt - issuedAt !== lifetimeMs[purpose] ||
    !validClaims(purpose, claims) ||
    claims.notBefore > issuedAt
  ) {
    invalidProof();
  }
  return { ...claims, issuedAt, expiresAt };
}

export const signBuilderOnboardingIntent = (claims: Intent, key: string) =>
  sign('intent', claims, key);
export const verifyBuilderOnboardingIntent = (token: string, key: string) =>
  verify('intent', token, key);
export const signBuilderOnboardingReceipt = (claims: Receipt, key: string) =>
  sign('receipt', claims, key);
export const verifyBuilderOnboardingReceipt = (token: string, key: string) =>
  verify('receipt', token, key);
