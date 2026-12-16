// @vitest-environment node

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

function stubBaseEnv() {
  vi.stubEnv('NODE_ENV', 'test');
  vi.stubEnv('GITHUB_ACTIONS', 'false');
  vi.stubEnv('GITHUB_REPOSITORY', '');
  vi.stubEnv('GITHUB_RUN_ID', '');
  vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'service-role-key');
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://supabase.example.com');
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_ANON_KEY', 'anon-key');
  vi.stubEnv('QUIZ_RPC_SERVER_SECRET', 'quiz-test-secret');
}

function loadConfigModule() {
  vi.resetModules();
  return import('./config');
}

describe('insurance config helpers', () => {
  beforeEach(() => {
    vi.resetModules();
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    stubBaseEnv();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('resolves MyCover public key, product IDs, and test-mode detection', async () => {
    vi.stubEnv('MYCOVER_SECRET_KEY', 'MCASECK_TEST|12345');
    vi.stubEnv('NEXT_PUBLIC_MYCOVER_PUBLIC_KEY', 'MCAPUBK_TEST|67890');
    vi.stubEnv('MYCOVER_GADGET_PRODUCT_ID', 'custom-gadget-id');
    vi.stubEnv('MYCOVER_LAPTOP_PRODUCT_ID', 'custom-laptop-id');

    const {
      getMyCoverPublicKey,
      getMyCoverGadgetProductId,
      getMyCoverLaptopProductId,
      isMyCoverTestMode,
    } = await loadConfigModule();

    expect(getMyCoverPublicKey()).toBe('MCAPUBK_TEST|67890');
    expect(getMyCoverGadgetProductId()).toBe('custom-gadget-id');
    expect(getMyCoverLaptopProductId()).toBe('custom-laptop-id');
    expect(isMyCoverTestMode()).toBe(true);
  });

  it('defaults MyCover gadget and laptop product IDs when unset', async () => {
    delete process.env.NEXT_PUBLIC_MYCOVER_GADGET_PRODUCT_ID;
    delete process.env.MYCOVER_GADGET_PRODUCT_ID;
    delete process.env.MYCOVER_LAPTOP_PRODUCT_ID;
    delete process.env.NEXT_PUBLIC_MYCOVER_PUBLIC_KEY;
    delete process.env.MYCOVER_PUBLIC_KEY;
    delete process.env.MYCOVER_SECRET_KEY;

    const {
      getMyCoverGadgetProductId,
      getMyCoverLaptopProductId,
      isMyCoverTestMode,
    } = await loadConfigModule();

    expect(getMyCoverGadgetProductId()).toBe(
      'eec0711c-1e4a-453b-a26c-2726e0a1a7cc'
    );
    expect(getMyCoverLaptopProductId()).toBe(
      '5776bfc5-a387-4980-8ca4-708c0f083314'
    );
    expect(isMyCoverTestMode()).toBe(false);
  });

  it('resolves MYCOVER_AUTHORIZED_MERCHANT_ID only on the server', async () => {
    vi.stubEnv('MYCOVER_AUTHORIZED_MERCHANT_ID', '  merch-ogabassey  ');
    const { getMyCoverAuthorizedMerchantId } = await loadConfigModule();

    expect(getMyCoverAuthorizedMerchantId()).toBe('merch-ogabassey');

    vi.stubGlobal('window', {});
    try {
      expect(() => getMyCoverAuthorizedMerchantId()).toThrow(
        /cannot be accessed on the client/
      );
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('resolves INSURANCE_SDK_CLAIM_TOKEN_SECRET and INSURANCE_ACTIVATION_FINALIZE_HMAC_SECRET only on the server', async () => {
    delete process.env.INSURANCE_SDK_CLAIM_TOKEN_SECRET;
    delete process.env.INSURANCE_ACTIVATION_FINALIZE_HMAC_SECRET;
    const initial = await loadConfigModule();
    expect(initial.getInsuranceSdkClaimSecret()).toBeNull();
    expect(initial.getInsuranceActivationFinalizeHmacSecret()).toBeNull();

    vi.stubEnv('INSURANCE_SDK_CLAIM_TOKEN_SECRET', 'custom-claim-token-secret');
    vi.stubEnv(
      'INSURANCE_ACTIVATION_FINALIZE_HMAC_SECRET',
      'custom-finalize-hmac-secret'
    );
    const {
      getInsuranceActivationFinalizeHmacSecret,
      getInsuranceSdkClaimSecret,
      getMyCoverSecretKey,
    } = await loadConfigModule();

    expect(getInsuranceSdkClaimSecret()).toBe('custom-claim-token-secret');
    expect(getInsuranceActivationFinalizeHmacSecret()).toBe(
      'custom-finalize-hmac-secret'
    );
    expect(getMyCoverSecretKey()).toBeUndefined();

    vi.stubGlobal('window', {});
    try {
      expect(() => getInsuranceSdkClaimSecret()).toThrow(
        /cannot be accessed on the client/
      );
      expect(() => getInsuranceActivationFinalizeHmacSecret()).toThrow(
        /cannot be accessed on the client/
      );
      expect(() => getMyCoverSecretKey()).toThrow(
        /cannot be accessed on the client/
      );
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('rejects MCASECK secret keys misconfigured as NEXT_PUBLIC_MYCOVER_PUBLIC_KEY', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.stubEnv('NEXT_PUBLIC_MYCOVER_PUBLIC_KEY', 'MCASECK_LIVE|secret-leak');
    const mod1 = await loadConfigModule();
    expect(mod1.getMyCoverPublicKey()).toBeUndefined();
    expect(warnSpy).toHaveBeenCalledTimes(1);

    vi.stubEnv('NEXT_PUBLIC_MYCOVER_PUBLIC_KEY', 'mcaseck|legacy-secret');
    const mod2 = await loadConfigModule();
    expect(mod2.getMyCoverPublicKey()).toBeUndefined();

    vi.stubEnv('NEXT_PUBLIC_MYCOVER_PUBLIC_KEY', 'MCAPUBK_LIVE|real-public');
    const mod3 = await loadConfigModule();
    expect(mod3.getMyCoverPublicKey()).toBe('MCAPUBK_LIVE|real-public');
  });
});
