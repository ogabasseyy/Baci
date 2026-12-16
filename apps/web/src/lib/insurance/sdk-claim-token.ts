import {
  createCipheriv,
  createDecipheriv,
  createHmac,
  randomBytes,
} from 'node:crypto';
import { isInsurancePolicyClaimable } from '@baci/shared';
import {
  getInsuranceSdkClaimSecret,
  getMyCoverGadgetProductId,
  getMyCoverLaptopProductId,
} from '@/lib/insurance/config';
import { MYCOVER_PRODUCTS } from '@/lib/mycover';
import type { InsurancePolicyDbRow } from './customer-insurance-types';

const SDK_CLAIM_TOKEN_VERSION = 2;
const SDK_CLAIM_TOKEN_PREFIX = 'v2';
const SDK_CLAIM_KEY_DOMAIN = 'baci:insurance-sdk-claim-token:v2';
const DEFAULT_TTL_SECONDS = 300;
const IV_BYTES = 12;
const AUTH_TAG_BYTES = 16;

interface SdkClaimTokenPayload {
  v: number;
  pid: string;
  pn?: string | null;
  em?: string | null;
  plid?: string | null;
  cid?: string | null;
  ct?: 'Gadget' | null;
  cn?: string | null;
  ph?: string | null;
  act?: 'claim' | 'renewal' | null;
  exp: number;
}

export interface VerifiedSdkClaimPayload {
  productId: string;
  policyNumber: string | null;
  email: string | null;
  policyId: string | null;
  claimId: string | null;
  claimType: 'Gadget';
  customerName: string | null;
  phone: string | null;
  action: 'claim' | 'renewal';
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

function deriveEncryptionKey(rawSecret: string): Buffer {
  return createHmac('sha256', rawSecret).update(SDK_CLAIM_KEY_DOMAIN).digest();
}

/**
 * Mints a short-lived AES-256-GCM encrypted token authorizing
 * `/insurance/sdk-claim` without exposing decodable PII in the query string.
 */
export function signSdkClaimToken(
  payload: {
    productId: string;
    policyNumber?: string | null;
    email?: string | null;
    policyId?: string | null;
    claimId?: string | null;
    claimType?: 'Gadget' | null;
    customerName?: string | null;
    phone?: string | null;
    action?: 'claim' | 'renewal' | null;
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
    plid: payload.policyId?.trim() || null,
    cid: payload.claimId?.trim() || null,
    ct: payload.claimType ?? 'Gadget',
    cn: payload.customerName?.trim() || null,
    ph: payload.phone?.trim() || null,
    act: payload.action === 'renewal' ? 'renewal' : 'claim',
    exp: nowSec + ttlSeconds,
  };

  const iv = randomBytes(IV_BYTES);
  const key = deriveEncryptionKey(rawSecret);
  const cipher = createCipheriv('aes-256-gcm', key, iv, {
    authTagLength: AUTH_TAG_BYTES,
  });
  cipher.setAAD(Buffer.from(SDK_CLAIM_KEY_DOMAIN, 'utf8'));

  const ciphertext = Buffer.concat([
    cipher.update(JSON.stringify(tokenPayload), 'utf8'),
    cipher.final(),
  ]);
  const authTag = cipher.getAuthTag();

  return [
    SDK_CLAIM_TOKEN_PREFIX,
    iv.toString('base64url'),
    ciphertext.toString('base64url'),
    authTag.toString('base64url'),
  ].join('.');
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
  if (parts.length !== 4 || parts[0] !== SDK_CLAIM_TOKEN_PREFIX) {
    return null;
  }

  const [, ivB64, ciphertextB64, authTagB64] = parts;
  if (!ivB64 || !ciphertextB64 || !authTagB64) {
    return null;
  }

  try {
    const iv = Buffer.from(ivB64, 'base64url');
    const ciphertext = Buffer.from(ciphertextB64, 'base64url');
    const authTag = Buffer.from(authTagB64, 'base64url');

    if (
      iv.length !== IV_BYTES ||
      authTag.length !== AUTH_TAG_BYTES ||
      ciphertext.length === 0
    ) {
      return null;
    }

    const decipher = createDecipheriv(
      'aes-256-gcm',
      deriveEncryptionKey(rawSecret),
      iv,
      { authTagLength: AUTH_TAG_BYTES }
    );
    decipher.setAAD(Buffer.from(SDK_CLAIM_KEY_DOMAIN, 'utf8'));
    decipher.setAuthTag(authTag);

    const plaintext = Buffer.concat([
      decipher.update(ciphertext),
      decipher.final(),
    ]).toString('utf8');
    const parsed = JSON.parse(plaintext) as Partial<SdkClaimTokenPayload>;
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
      policyId:
        typeof parsed.plid === 'string' && parsed.plid.trim()
          ? parsed.plid.trim()
          : null,
      claimId:
        typeof parsed.cid === 'string' && parsed.cid.trim()
          ? parsed.cid.trim()
          : null,
      claimType: 'Gadget',
      customerName:
        typeof parsed.cn === 'string' && parsed.cn.trim()
          ? parsed.cn.trim()
          : null,
      phone:
        typeof parsed.ph === 'string' && parsed.ph.trim()
          ? parsed.ph.trim()
          : null,
      action: parsed.act === 'renewal' ? 'renewal' : 'claim',
    };
  } catch {
    return null;
  }
}

/**
 * Mints an encrypted SDK claim token only when the policy passes the full
 * server-side claimability gate (active, unexpired, inspection completed).
 */
export function mintSdkClaimTokenForPolicy(
  policy: InsurancePolicyDbRow,
  options: {
    orderDelivered: boolean;
    fallbackEmail?: string | null;
    now?: Date;
  }
): string | null {
  const claimable = isInsurancePolicyClaimable({
    hasPolicy: true,
    policyStatus: policy.status,
    policyExpiryDate: policy.policy_expiry_date,
    orderDelivered: options.orderDelivered,
    claimStatus: policy.claim_status,
    claimStage: policy.claim_stage,
    claimProgress: policy.claim_progress,
    claimComment: policy.claim_comment,
    claimLink: policy.claim_link,
    inspectionLink: policy.inspection_link,
    inspectionStatus: policy.inspection_status,
    now: options.now,
  });

  if (!claimable) {
    return null;
  }

  return signSdkClaimToken(
    {
      productId: policy.mycover_product_id || getMyCoverGadgetProductId(),
      policyNumber: policy.mycover_policy_number,
      email: policy.customer_email || options.fallbackEmail || null,
      policyId: policy.mycover_policy_id ?? null,
      claimId: policy.claim_id ?? null,
      claimType: 'Gadget',
      customerName: policy.customer_name ?? null,
      phone: policy.customer_phone ?? null,
      action: 'claim',
    },
    options.now ? { nowMs: options.now.getTime() } : undefined
  );
}
