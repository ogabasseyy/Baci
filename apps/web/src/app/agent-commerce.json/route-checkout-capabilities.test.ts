// @vitest-environment node

import { generateKeyPairSync } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mockGetMerchantByIdentifier = vi.fn();

vi.mock('server-only', () => ({}));

vi.mock('@/lib/cached-data', () => ({
  getMerchantByIdentifier: (...args: unknown[]) =>
    mockGetMerchantByIdentifier(...args),
}));

process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-role-key';
process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://supabase.example.com';
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'anon-key';
process.env.NEXT_PUBLIC_ROOT_DOMAIN = 'usebaci.com';

const { GET } = await import('./route');

function createValidAgenticPrivateJwk() {
  const { privateKey } = generateKeyPairSync('ec', {
    namedCurve: 'P-256',
  });
  return JSON.stringify({
    ...privateKey.export({ format: 'jwk' }),
    alg: 'ES256',
    kid: 'agentic-test-key',
  });
}

function stubBaseEnv() {
  vi.stubEnv('NODE_ENV', 'test');
  vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'service-role-key');
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://supabase.example.com');
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_ANON_KEY', 'anon-key');
  vi.stubEnv('OPENAI_AGENTIC_MERCHANT_SLUG', '');
  vi.stubEnv('OPENAI_AGENTIC_API_KEY', '');
  vi.stubEnv('OPENAI_AGENTIC_CONFIRMATION_KEY', '');
  vi.stubEnv('OPENAI_AGENTIC_CONFIRMATION_KEY_PREVIOUS', '');
  vi.stubEnv('OPENAI_AGENTIC_SIGNING_KEY', '');
  vi.stubEnv('OPENAI_AGENTIC_SIGNING_KEY_PREVIOUS', '');
  delete process.env.SUPABASE_AGENTIC_JWT_PRIVATE_JWK;
  delete process.env.SUPABASE_JWT_SECRET;
  vi.stubEnv('PAYSTACK_SECRET_KEY', '');
}

function stubAgenticCheckoutEnv() {
  vi.stubEnv('OPENAI_AGENTIC_MERCHANT_SLUG', 'another-store');
  vi.stubEnv('OPENAI_AGENTIC_API_KEY', 'agent-api-key');
  vi.stubEnv('OPENAI_AGENTIC_CONFIRMATION_KEY', 'confirmation-key');
  vi.stubEnv('OPENAI_AGENTIC_SIGNING_KEY', 'signing-key');
  vi.stubEnv(
    'SUPABASE_AGENTIC_JWT_PRIVATE_JWK',
    createValidAgenticPrivateJwk()
  );
  vi.stubEnv('PAYSTACK_SECRET_KEY', 'paystack-secret');
}

function stubAgenticCheckoutEnvWithoutPaystack() {
  stubAgenticCheckoutEnv();
  vi.stubEnv('PAYSTACK_SECRET_KEY', '');
}

function stubAgenticCheckoutEnvWithLegacyJwtSecret() {
  stubAgenticCheckoutEnv();
  delete process.env.SUPABASE_AGENTIC_JWT_PRIVATE_JWK;
  vi.stubEnv('SUPABASE_JWT_SECRET', 'legacy-jwt-secret');
}

function stubAgenticCheckoutEnvWithoutSigningMaterial() {
  stubAgenticCheckoutEnv();
  delete process.env.SUPABASE_AGENTIC_JWT_PRIVATE_JWK;
  delete process.env.SUPABASE_JWT_SECRET;
}

describe('GET /agent-commerce.json checkout capabilities', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    stubBaseEnv();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('does not advertise checkout on non-configured storefront merchants', async () => {
    mockGetMerchantByIdentifier.mockResolvedValue({
      business_name: 'Another Store',
      custom_domain: 'another.example',
      is_published: true,
      id: 'merchant-2',
      paystack_subaccount_code: 'ACCT_TESTMOCK1234567',
      slug: 'another-store',
    });

    const response = await GET(
      new Request('https://another.example/agent-commerce.json', {
        headers: { host: 'another.example' },
      })
    );
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.capabilities).toEqual(['catalog.read']);
    expect(body.auth).toBeNull();
    expect(body.links.checkout_sessions).toBeUndefined();
    expect(body.links.checkout_session_complete).toBeUndefined();
    expect(body.links.product_api).toBe(
      'https://another.example/api/storefront/another-store/products'
    );
  });

  it('advertises checkout for the configured agentic merchant slug', async () => {
    stubAgenticCheckoutEnv();
    mockGetMerchantByIdentifier.mockResolvedValue({
      business_name: 'Another Store',
      custom_domain: 'another.example',
      is_published: true,
      id: 'merchant-2',
      paystack_subaccount_code: 'ACCT_TESTMOCK1234567',
      slug: 'another-store',
    });
    const response = await GET(
      new Request('https://another.example/agent-commerce.json', {
        headers: { host: 'another.example' },
      })
    );
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.capabilities).toContain('checkout.session.complete');
    expect(body.capabilities).toContain('order.read');
    expect(body.payment_methods).toEqual(['paystack_bank_transfer']);
    expect(body.auth).toMatchObject({
      type: 'bearer_hmac',
      request_signing: {
        algorithm: 'hmac-sha256',
        required_headers: [
          'api-version',
          'authorization',
          'request-id',
          'signature',
          'timestamp',
        ],
        mutation_required_headers: [
          'api-version',
          'authorization',
          'request-id',
          'signature',
          'timestamp',
          'idempotency-key',
        ],
        optional_identity_headers: ['agent-id'],
        signed_payload:
          'json(api_version, body, idempotency_key, method, pathname, request_id, timestamp, optional agent_id)',
      },
    });
    expect(body.links.checkout_sessions).toBe(
      'https://another.example/api/agentic/checkout_sessions'
    );
    expect(body.links.checkout_session_complete).toBe(
      'https://another.example/api/agentic/checkout_sessions/{session_id}/complete'
    );
    expect(body.links.order).toBe(
      'https://another.example/api/agentic/orders/{order_id}'
    );
  });

  it('advertises checkout when legacy Supabase JWT signing material is configured', async () => {
    stubAgenticCheckoutEnvWithLegacyJwtSecret();
    mockGetMerchantByIdentifier.mockResolvedValue({
      business_name: 'Another Store',
      custom_domain: 'another.example',
      is_published: true,
      id: 'merchant-2',
      paystack_subaccount_code: 'ACCT_TESTMOCK1234567',
      slug: 'another-store',
    });
    const response = await GET(
      new Request('https://another.example/agent-commerce.json', {
        headers: { host: 'another.example' },
      })
    );
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.capabilities).toContain('checkout.session.complete');
    expect(body.capabilities).toContain('order.read');
    expect(body.auth?.type).toBe('bearer_hmac');
    expect(body.links.checkout_sessions).toBe(
      'https://another.example/api/agentic/checkout_sessions'
    );
  });

  it('does not advertise checkout when signing material is absent', async () => {
    stubAgenticCheckoutEnvWithoutSigningMaterial();
    mockGetMerchantByIdentifier.mockResolvedValue({
      business_name: 'Another Store',
      custom_domain: 'another.example',
      is_published: true,
      id: 'merchant-2',
      paystack_subaccount_code: 'ACCT_TESTMOCK1234567',
      slug: 'another-store',
    });
    const response = await GET(
      new Request('https://another.example/agent-commerce.json', {
        headers: { host: 'another.example' },
      })
    );
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.capabilities).toEqual(['catalog.read']);
    expect(body.auth).toBeNull();
    expect(body.links.checkout_sessions).toBeUndefined();
  });

  it('hides Paystack checkout but preserves order reads when the merchant subaccount is missing', async () => {
    stubAgenticCheckoutEnv();
    mockGetMerchantByIdentifier.mockResolvedValue({
      business_name: 'Another Store',
      custom_domain: 'another.example',
      is_published: true,
      id: 'merchant-2',
      paystack_subaccount_code: null,
      slug: 'another-store',
    });
    const response = await GET(
      new Request('https://another.example/agent-commerce.json', {
        headers: { host: 'another.example' },
      })
    );
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.capabilities).toEqual(['catalog.read', 'order.read']);
    expect(body.payment_methods).toEqual([]);
    expect(body.auth?.type).toBe('bearer_hmac');
    expect(body.links.order).toBe(
      'https://another.example/api/agentic/orders/{order_id}'
    );
    expect(body.links.checkout_sessions).toBeUndefined();
    expect(body.links.checkout_session_complete).toBeUndefined();
  });

  it('hides Paystack checkout but preserves order reads when Paystack secret is missing', async () => {
    stubAgenticCheckoutEnvWithoutPaystack();
    mockGetMerchantByIdentifier.mockResolvedValue({
      business_name: 'Another Store',
      custom_domain: 'another.example',
      is_published: true,
      id: 'merchant-2',
      paystack_subaccount_code: 'ACCT_TESTMOCK1234567',
      slug: 'another-store',
    });
    const response = await GET(
      new Request('https://another.example/agent-commerce.json', {
        headers: { host: 'another.example' },
      })
    );
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.capabilities).toEqual(['catalog.read', 'order.read']);
    expect(body.payment_methods).toEqual([]);
    expect(body.auth?.type).toBe('bearer_hmac');
    expect(body.links.order).toBe(
      'https://another.example/api/agentic/orders/{order_id}'
    );
    expect(body.links.checkout_sessions).toBeUndefined();
    expect(body.links.checkout_session_complete).toBeUndefined();
  });

  it('advertises checkout when pay on delivery is enabled without a subaccount', async () => {
    stubAgenticCheckoutEnvWithoutPaystack();
    mockGetMerchantByIdentifier.mockResolvedValue({
      business_name: 'Another Store',
      custom_domain: 'another.example',
      is_published: true,
      feature_settings: { pay_on_delivery_enabled: true },
      id: 'merchant-2',
      paystack_subaccount_code: null,
      slug: 'another-store',
    });
    const response = await GET(
      new Request('https://another.example/agent-commerce.json', {
        headers: { host: 'another.example' },
      })
    );
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.capabilities).toContain('checkout.session.complete');
    expect(body.capabilities).toContain('order.read');
    expect(body.payment_methods).toEqual(['pay_on_delivery']);
    expect(body.auth).not.toBeNull();
    expect(body.links.checkout_sessions).toBe(
      'https://another.example/api/agentic/checkout_sessions'
    );
    expect(body.links.checkout_session_complete).toBe(
      'https://another.example/api/agentic/checkout_sessions/{session_id}/complete'
    );
  });

  it('does not advertise Paystack bank transfer while DVA is paused', async () => {
    stubAgenticCheckoutEnv();
    vi.stubEnv('AGENTIC_PAYSTACK_DVA_MODE', 'paused');
    mockGetMerchantByIdentifier.mockResolvedValue({
      business_name: 'Another Store',
      custom_domain: 'another.example',
      is_published: true,
      feature_settings: { pay_on_delivery_enabled: true },
      id: 'merchant-2',
      paystack_subaccount_code: 'ACCT_TESTMOCK1234567',
      slug: 'another-store',
    });

    const response = await GET(
      new Request('https://another.example/agent-commerce.json', {
        headers: { host: 'another.example' },
      })
    );
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.payment_methods).toEqual(['pay_on_delivery']);
    expect(body.capabilities).toContain('checkout.session.complete');
    expect(body.links.checkout_session_complete).toBeDefined();
  });

  // Only discovery-safe catalog access is advertised when agent API env exists
  // but signing, confirmation, and payment runtime secrets are absent.
  it('does not advertise checkout when runtime secrets are incomplete', async () => {
    vi.stubEnv('OPENAI_AGENTIC_MERCHANT_SLUG', 'another-store');
    vi.stubEnv('OPENAI_AGENTIC_API_KEY', 'agent-api-key');
    mockGetMerchantByIdentifier.mockResolvedValue({
      business_name: 'Another Store',
      custom_domain: 'another.example',
      is_published: true,
      id: 'merchant-2',
      paystack_subaccount_code: 'ACCT_TESTMOCK1234567',
      slug: 'another-store',
    });
    const response = await GET(
      new Request('https://another.example/agent-commerce.json', {
        headers: { host: 'another.example' },
      })
    );
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.capabilities).toEqual(['catalog.read']);
    expect(body.auth).toBeNull();
    expect(body.links.checkout_sessions).toBeUndefined();
    expect(body.links.checkout_session_complete).toBeUndefined();
  });
});
