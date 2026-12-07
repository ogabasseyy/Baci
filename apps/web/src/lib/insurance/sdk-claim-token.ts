import { createHmac, timingSafeEqual } from 'node:crypto';
import {
  getInsuranceSdkClaimSecret,
  getMyCoverGadgetProductId,
  getMyCoverLaptopProductId,
} from '@/env';
import { MYCOVER_PRODUCTS } from '@/lib/mycover';

const SDK_CLAIM_TOKEN_VERSION = 1;
const SDK_CLAIM_KEY_DOMAIN = 'baci:insurance-sdk-claim-token:v1';
const DEFAULT_TTL_SECONDS = 1800;

interface SdkClaimTokenPayload {
  v: number;
  pid: string;
  pn?: string | null;
  em?: string | null;
  exp: number;
}

export interface VerifiedSdkClaimPayload {
  productId: string;
  policyNumber: string | null;
  email: string | null;
}

function getAllowedProductIds(): Set<string> {
  return new Set(
    [
      getMyCoverGadgetProductId(),
      getMyCoverLaptopProductId(),
      ...Object.keys(MYCOVER_PRODUCTS),
    ]
      .map((id) => id.trim())
      .filter(Boolean)
  );
}

export function resolveAllowedSdkClaimProductId(
  rawPid: string | null | undefined
): string | null {
  const trimmed = rawPid?.trim();
  if (!trimmed) {
    return null;
  }
  return getAllowedProductIds().has(trimmed) ? trimmed : null;
}

function deriveSigningKey(rawSecret: string): Buffer {
  return createHmac('sha256', rawSecret).update(SDK_CLAIM_KEY_DOMAIN).digest();
}

/**
 * Mints a short-lived HMAC-signed token authorizing `/insurance/sdk-claim`
 * to launch the claim widget only for the verified policy holder.
 */
export function signSdkClaimToken(
  payload: {
    productId: string;
    policyNumber?: string | null;
    email?: string | null;
  },
  options?: {
    nowMs?: number;
    ttlSeconds?: number;
    secret?: string;
  }
): string | null {
  const rawSecret = options?.secret?.trim() || getInsuranceSdkClaimSecret();
  const productId = resolveAllowedSdkClaimProductId(payload.productId);
  if (!rawSecret || !productId) {
    return null;
  }

  const nowSec = Math.floor((options?.nowMs ?? Date.now()) / 1000);
  const ttlSeconds = Math.max(60, options?.ttlSeconds ?? DEFAULT_TTL_SECONDS);
  const tokenPayload: SdkClaimTokenPayload = {
    v: SDK_CLAIM_TOKEN_VERSION,
    pid: productId,
    pn: payload.policyNumber?.trim() || null,
    em: payload.email?.trim() || null,
    exp: nowSec + ttlSeconds,
  };

  const encoded = Buffer.from(JSON.stringify(tokenPayload), 'utf8').toString(
    'base64url'
  );
  const signature = createHmac('sha256', deriveSigningKey(rawSecret))
    .update(encoded)
    .digest('hex');

  return `${encoded}.${signature}`;
}

export function verifySdkClaimToken(
  token: string | null | undefined,
  options?: {
    nowMs?: number;
    secret?: string;
  }
): VerifiedSdkClaimPayload | null {
  const rawSecret = options?.secret?.trim() || getInsuranceSdkClaimSecret();
  const trimmed = token?.trim();
  if (!rawSecret || !trimmed) {
    return null;
  }

  const parts = trimmed.split('.');
  if (parts.length !== 2) {
    return null;
  }

  const [encoded, providedSig] = parts;
  if (!encoded || !/^[0-9a-f]{64}$/.test(providedSig)) {
    return null;
  }

  const expectedSig = createHmac('sha256', deriveSigningKey(rawSecret))
    .update(encoded)
    .digest('hex');
  const providedBuf = Buffer.from(providedSig, 'hex');
  const expectedBuf = Buffer.from(expectedSig, 'hex');
  if (
    providedBuf.length !== expectedBuf.length ||
    !timingSafeEqual(providedBuf, expectedBuf)
  ) {
    return null;
  }

  try {
    const parsed = JSON.parse(
      Buffer.from(encoded, 'base64url').toString('utf8')
    ) as Partial<SdkClaimTokenPayload>;
    if (parsed.v !== SDK_CLAIM_TOKEN_VERSION) {
      return null;
    }

    const nowSec = Math.floor((options?.nowMs ?? Date.now()) / 1000);
    if (typeof parsed.exp !== 'number' || parsed.exp <= nowSec) {
      return null;
    }

    const productId = resolveAllowedSdkClaimProductId(parsed.pid);
    if (!productId) {
      return null;
    }

    return {
      productId,
      policyNumber:
        typeof parsed.pn === 'string' && parsed.pn.trim()
          ? parsed.pn.trim()
          : null,
      email:
        typeof parsed.em === 'string' && parsed.em.trim()
          ? parsed.em.trim()
          : null,
    };
  } catch {
    return null;
  }
}
