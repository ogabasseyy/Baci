/**
 * Resolves the MyCover API secret key on the server.
 */
export const getMyCoverSecretKey = (): string | undefined => {
  if (typeof window !== 'undefined')
    throw new Error('MYCOVER_SECRET_KEY cannot be accessed on the client');
  return process.env.MYCOVER_SECRET_KEY?.trim() || undefined;
};

/**
 * Resolves the MyCover public key across client-exposed and server-only env vars.
 * Rejects any value shaped like a MyCover secret key (`MCASECK...`) so a
 * misconfigured env var never exposes secret credentials to client components.
 */
export const getMyCoverPublicKey = (): string | undefined => {
  const raw =
    process.env.NEXT_PUBLIC_MYCOVER_PUBLIC_KEY?.trim() ||
    (typeof window === 'undefined'
      ? process.env.MYCOVER_PUBLIC_KEY?.trim()
      : undefined) ||
    undefined;

  if (!raw) return undefined;
  if (raw.toUpperCase().startsWith('MCASECK')) {
    if (typeof window === 'undefined') {
      console.warn(
        '[MyCover Config] Refusing MCASECK secret key in NEXT_PUBLIC_MYCOVER_PUBLIC_KEY; expected MCAPUBK_*'
      );
    }
    return undefined;
  }
  return raw;
};

/** Resolves the configured MyCover gadget insurance product ID or its default. */
export const getMyCoverGadgetProductId = (): string =>
  process.env.NEXT_PUBLIC_MYCOVER_GADGET_PRODUCT_ID?.trim() ||
  (typeof window === 'undefined'
    ? process.env.MYCOVER_GADGET_PRODUCT_ID?.trim()
    : undefined) ||
  'eec0711c-1e4a-453b-a26c-2726e0a1a7cc';

/** Resolves the configured MyCover laptop insurance product ID or its default. */
export const getMyCoverLaptopProductId = (): string =>
  (typeof window === 'undefined'
    ? process.env.MYCOVER_LAPTOP_PRODUCT_ID?.trim()
    : undefined) || '5776bfc5-a387-4980-8ca4-708c0f083314';

/** Server-only override identifying the merchant authorized for legacy MyCover sync. */
export const getMyCoverAuthorizedMerchantId = (): string | undefined => {
  if (typeof window !== 'undefined')
    throw new Error(
      'MYCOVER_AUTHORIZED_MERCHANT_ID cannot be accessed on the client'
    );
  return process.env.MYCOVER_AUTHORIZED_MERCHANT_ID?.trim() || undefined;
};

/** Server-only HMAC secret used to sign hosted SDK claim tokens. */
export const getInsuranceSdkClaimSecret = (): string | null => {
  if (typeof window !== 'undefined')
    throw new Error(
      'INSURANCE_SDK_CLAIM_TOKEN_SECRET cannot be accessed on the client'
    );
  return process.env.INSURANCE_SDK_CLAIM_TOKEN_SECRET?.trim() || null;
};

/** Server-only HMAC secret used to attest Option B activation finalization RPC calls. */
export const getInsuranceActivationFinalizeHmacSecret = (): string | null => {
  if (typeof window !== 'undefined')
    throw new Error(
      'INSURANCE_ACTIVATION_FINALIZE_HMAC_SECRET cannot be accessed on the client'
    );
  return process.env.INSURANCE_ACTIVATION_FINALIZE_HMAC_SECRET?.trim() || null;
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
