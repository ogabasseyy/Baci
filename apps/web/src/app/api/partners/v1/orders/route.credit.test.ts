import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getPartnerProfiles } from '../partner-profiles';
import { POST } from './route';

const mocks = vi.hoisted(() => ({
  anonRpc: vi.fn(),
  scopedRpc: vi.fn(),
  scopedClient: vi.fn(),
  proof: vi.fn(),
  rateLimit: vi.fn(),
  warn: vi.fn(),
}));
vi.mock('@/lib/logger', () => ({ logger: { warn: mocks.warn } }));
vi.mock('@/lib/supabase/anon', () => ({
  createAnonClient: () => ({ rpc: mocks.anonRpc }),
}));
vi.mock('@/lib/checkout/storefront-order-rpc-client', () => ({
  createStorefrontOrderRpcClient: mocks.scopedClient,
}));
vi.mock('@/lib/shipping/shipping-quote-route-proof', () => ({
  createShippingQuoteRouteProof: mocks.proof,
}));
vi.mock('@/lib/tenant-rate-limit', () => ({
  checkTenantRateLimitDetailed: mocks.rateLimit,
}));

const merchantId = '6b5cb8a4-5575-456c-b936-8cdfae30db74';
const orderToken = 'synthetic-orders-token-with-enough-entropy-for-tests';
const creditInput = {
  quote_id: '20000000-0000-4000-8000-000000000001',
  partner_order_id: 'external-reference-1',
  recipient: {
    name: 'Test Recipient',
    phone: '+2348000000000',
    email: 'recipient@example.invalid',
  },
  settlement_method: 'ship_on_credit',
  square_payment_reference: 'square-fixture-reference',
};

function request(body: unknown = creditInput) {
  return new Request('https://example.test/api/partners/v1/orders', {
    method: 'POST',
    headers: {
      authorization: `Bearer ${orderToken}`,
      'Idempotency-Key': 'synthetic-order-attempt-key',
    },
    body: JSON.stringify(body),
  });
}

describe('partner credit order intake', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.stubEnv('CROSSREM_ORDER_TOKEN', orderToken);
    vi.stubEnv('CROSSREM_SHIP_ON_CREDIT_ENABLED', 'true');
    mocks.rateLimit.mockResolvedValue({ verdict: 'allowed' });
    mocks.proof.mockReturnValue({ signature: 'fixture-proof' });
    mocks.scopedClient.mockReturnValue({ rpc: mocks.scopedRpc });
  });
  afterEach(() => vi.unstubAllEnvs());

  it('keeps the database allowlist bound to the configured CrossRem profile', () => {
    const [profile] = getPartnerProfiles();
    const sql = readFileSync(
      resolve(
        __dirname,
        '../../../../../../../../supabase/migrations/20261204151500_crossrem_ship_on_credit_handoff.sql'
      ),
      'utf8'
    );

    expect(sql).toContain(`p_connection_id IS DISTINCT FROM '${profile.id}'`);
    expect(sql).toContain(
      `p_merchant_id IS DISTINCT FROM '${profile.merchantId}'::uuid`
    );
  });

  it.each([
    ['22023', 'invalid_partner_credit_order', 503, 'ORDER_INTAKE_UNAVAILABLE'],
    [
      '42501',
      'invalid_partner_credit_order_proof',
      403,
      'INVALID_CREDIT_HANDOFF_PROOF',
    ],
  ] as const)('maps credit handoff RPC error %s/%s', async (code, message, status, responseCode) => {
    mocks.scopedRpc.mockResolvedValue({ data: null, error: { code, message } });

    const response = await POST(request());

    expect(response.status).toBe(status);
    expect(await response.json()).toMatchObject({
      error: { code: responseCode },
    });
    expect(mocks.anonRpc).not.toHaveBeenCalled();
  });

  it.each([
    ['partner_quote_economics_invalid', 'partner_quote_economics_invalid'],
    ['partner_quote_economics_mismatch', 'partner_quote_economics_mismatch'],
    ['partner_recipient_incomplete', 'partner_recipient_incomplete'],
    ['partner_credit_order_changed', 'partner_credit_order_changed'],
    ['partner_order_tax_changed', 'partner_order_tax_changed'],
    [
      'partner_order_price_or_items_changed',
      'partner_order_price_or_items_changed',
    ],
    ['unrecognized database message', 'unknown'],
  ])('logs a safe credit rejection reason for %s', async (message, reason) => {
    mocks.scopedRpc.mockResolvedValue({
      data: null,
      error: { code: 'PBC01', message, details: 'private recipient details' },
    });

    const response = await POST(request());

    expect(response.status).toBe(409);
    const body = await response.json();
    expect(body).toEqual({
      error: { code: 'ORDER_REVIEW_REQUIRED' },
      request_id: expect.any(String),
    });
    expect(mocks.warn).toHaveBeenCalledExactlyOnceWith({
      message: 'Partner credit handoff requires review',
      connectionId: 'crossrem-ogabassey',
      requestId: body.request_id,
      reason,
    });
    expect(mocks.anonRpc).not.toHaveBeenCalled();
  });

  it('submits the handoff through the merchant-scoped client', async () => {
    const orderId = '20000000-0000-4000-8000-000000000003';
    mocks.scopedRpc.mockResolvedValue({
      data: {
        submission_id: '20000000-0000-4000-8000-000000000002',
        partner_order_id: creditInput.partner_order_id,
        received_at: '2026-11-20T15:00:00+00:00',
        status: 'accepted',
        order_id: orderId,
      },
      error: null,
    });

    const response = await POST(request());

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      status: 'accepted',
      order_id: orderId,
    });
    expect(mocks.proof).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'submit_partner_credit_order' })
    );
    expect(mocks.scopedClient).toHaveBeenCalledExactlyOnceWith({
      fallbackClient: { rpc: mocks.anonRpc },
      hasCanonicalDeliveryMetadata: false,
      merchantId,
      userId: null,
    });
    expect(mocks.scopedRpc).toHaveBeenCalledWith(
      'submit_partner_credit_order',
      expect.objectContaining({
        p_connection_id: 'crossrem-ogabassey',
        p_submission: {
          recipient: creditInput.recipient,
          settlement_method: 'ship_on_credit',
          square_payment_reference: creditInput.square_payment_reference,
        },
      })
    );
    expect(mocks.anonRpc).not.toHaveBeenCalled();
  });

  it('fails closed when the scoped client cannot initialize', async () => {
    mocks.scopedClient.mockImplementationOnce(() => {
      throw new Error('Synthetic signing configuration failure');
    });

    const response = await POST(request());

    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({
      error: { code: 'ORDER_INTAKE_UNAVAILABLE' },
      request_id: expect.any(String),
    });
    expect(mocks.anonRpc).not.toHaveBeenCalled();
    expect(mocks.scopedRpc).not.toHaveBeenCalled();
  });

  it('keeps credit intake off by default and disallows a mixed paid payload', async () => {
    vi.stubEnv('CROSSREM_SHIP_ON_CREDIT_ENABLED', '');
    expect((await POST(request())).status).toBe(403);
    expect(
      (
        await POST(
          request({
            ...creditInput,
            payment: {
              reference: 'reference-one',
              source: 'crossrem',
              amount_minor: 171200,
              currency: 'NGN',
            },
          })
        )
      ).status
    ).toBe(400);
    expect(mocks.scopedClient).not.toHaveBeenCalled();
    expect(mocks.anonRpc).not.toHaveBeenCalled();
  });
});
