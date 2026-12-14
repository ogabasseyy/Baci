import { env, getMyCoverSecretKey } from '@/env';

/**
 * Resolves the MyCover public key across client-exposed and server-only env vars.
 */
export const getMyCoverPublicKey = (): string | undefined =>
  process.env.NEXT_PUBLIC_MYCOVER_PUBLIC_KEY?.trim() ||
  env?.NEXT_PUBLIC_MYCOVER_PUBLIC_KEY?.trim() ||
  (typeof window === 'undefined'
    ? process.env.MYCOVER_PUBLIC_KEY?.trim() || env?.MYCOVER_PUBLIC_KEY?.trim()
    : undefined) ||
  undefined;

/** Resolves the configured MyCover gadget insurance product ID or its default. */
export const getMyCoverGadgetProductId = (): string =>
  process.env.NEXT_PUBLIC_MYCOVER_GADGET_PRODUCT_ID?.trim() ||
  env?.NEXT_PUBLIC_MYCOVER_GADGET_PRODUCT_ID?.trim() ||
  (typeof window === 'undefined'
    ? process.env.MYCOVER_GADGET_PRODUCT_ID?.trim() ||
      env?.MYCOVER_GADGET_PRODUCT_ID?.trim()
    : undefined) ||
  'eec0711c-1e4a-453b-a26c-2726e0a1a7cc';

/** Resolves the configured MyCover laptop insurance product ID or its default. */
export const getMyCoverLaptopProductId = (): string =>
  (typeof window === 'undefined'
    ? process.env.MYCOVER_LAPTOP_PRODUCT_ID?.trim() ||
      env?.MYCOVER_LAPTOP_PRODUCT_ID?.trim()
    : undefined) || '5776bfc5-a387-4980-8ca4-708c0f083314';

/** Server-only override identifying the merchant authorized for legacy MyCover sync. */
export const getMyCoverAuthorizedMerchantId = (): string | undefined => {
  if (typeof window !== 'undefined')
    throw new Error(
      'MYCOVER_AUTHORIZED_MERCHANT_ID cannot be accessed on the client'
    );
  return (
    process.env.MYCOVER_AUTHORIZED_MERCHANT_ID?.trim() ||
    env?.MYCOVER_AUTHORIZED_MERCHANT_ID?.trim() ||
    undefined
  );
};

/** Server-only HMAC secret used to sign hosted SDK claim tokens. */
export const getInsuranceSdkClaimSecret = (): string | null => {
  if (typeof window !== 'undefined')
    throw new Error(
      'INSURANCE_SDK_CLAIM_TOKEN_SECRET cannot be accessed on the client'
    );
  return (
    process.env.INSURANCE_SDK_CLAIM_TOKEN_SECRET?.trim() ||
    env?.INSURANCE_SDK_CLAIM_TOKEN_SECRET?.trim() ||
    process.env.SUPABASE_SERVICE_ROLE_KEY?.trim() ||
    env?.SUPABASE_SERVICE_ROLE_KEY?.trim() ||
    null
  );
};

/** Returns true when either the MyCover public or secret key targets test mode. */
export const isMyCoverTestMode = (): boolean => {
  const publicKey = getMyCoverPublicKey();
  const secretKey =
    typeof window === 'undefined' ? getMyCoverSecretKey() : undefined;
  return Boolean(
    publicKey?.toUpperCase().includes('TEST') ||
      secretKey?.toUpperCase().includes('TEST')
  );
};
