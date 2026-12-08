import { decodeBase64UrlToBytes } from './edge-jwt-validator';
import {
  CLOCK_SKEW_TOLERANCE_SECONDS,
  EDGE_AUTH_COOKIE_NAME,
  EDGE_DRAFT_COOKIE_NAME,
  MAX_EDGE_OVERRIDE_TTL_SECONDS,
} from './edge-override-constants';

export { EDGE_AUTH_COOKIE_NAME, EDGE_DRAFT_COOKIE_NAME };

function encodeBytesToBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }
  return btoa(binary)
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
}

async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(value)
  );
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function importHmacKey(
  secret: string,
  usage: 'sign' | 'verify'
): Promise<CryptoKey | null> {
  const trimmed = secret.trim();
  if (trimmed.length < 32) return Promise.resolve(null);
  return crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(trimmed),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    [usage]
  );
}

export async function signEdgeOverrideProofToken(options: {
  kind: 'draft' | 'auth';
  merchantId: string;
  credentialMaterial: string;
  sharedSecret: string;
  expEpochSec: number;
}): Promise<string> {
  const key = await importHmacKey(options.sharedSecret, 'sign');
  if (!key) throw new Error('EDGE_OVERRIDE_SECRET_TOO_SHORT');
  const normMerchant = options.merchantId.trim().toLowerCase();
  const digestHex = await sha256Hex(options.credentialMaterial);
  const message = `baci-edge-${options.kind}:v1:${normMerchant}:${options.expEpochSec}:${digestHex}`;
  const sig = await crypto.subtle.sign(
    'HMAC',
    key,
    new TextEncoder().encode(message)
  );
  return `${options.expEpochSec}.${encodeBytesToBase64Url(new Uint8Array(sig))}`;
}

export async function verifyEdgeOverrideProofToken(options: {
  kind: 'draft' | 'auth';
  rawToken: string | null | undefined;
  merchantId: string | undefined;
  credentialMaterial: string | null;
  sharedSecret: string | undefined;
  nowMs?: number;
}): Promise<boolean> {
  const { rawToken, merchantId, credentialMaterial, sharedSecret } = options;
  if (!rawToken || !merchantId?.trim() || !credentialMaterial || !sharedSecret)
    return false;
  const dot = rawToken.indexOf('.');
  if (dot <= 0 || dot !== rawToken.lastIndexOf('.')) return false;
  const rawExp = rawToken.slice(0, dot);
  const rawSig = rawToken.slice(dot + 1);
  if (!/^\d{10,12}$/.test(rawExp)) return false;
  const expEpochSec = Number(rawExp);
  const nowSec = Math.floor((options.nowMs ?? Date.now()) / 1000);
  if (
    !Number.isSafeInteger(expEpochSec) ||
    expEpochSec <= nowSec ||
    expEpochSec >
      nowSec + MAX_EDGE_OVERRIDE_TTL_SECONDS + CLOCK_SKEW_TOLERANCE_SECONDS
  ) {
    return false;
  }
  const sigBytes = decodeBase64UrlToBytes(rawSig);
  if (sigBytes?.length !== 32) return false;
  const key = await importHmacKey(sharedSecret, 'verify');
  if (!key) return false;
  const normMerchant = merchantId.trim().toLowerCase();
  const digestHex = await sha256Hex(credentialMaterial);
  const message = `baci-edge-${options.kind}:v1:${normMerchant}:${expEpochSec}:${digestHex}`;
  return crypto.subtle.verify(
    'HMAC',
    key,
    sigBytes,
    new TextEncoder().encode(message)
  );
}
