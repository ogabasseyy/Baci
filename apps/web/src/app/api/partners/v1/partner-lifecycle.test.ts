import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { POST as reconcile } from '@/app/api/internal/partner-order-reconciliation/route';
import { POST as shipOnCredit } from '@/app/api/orders/[id]/ship-on-credit/route';
import { confirmPaystackDvaByOrderAccount } from '@/lib/payments/confirm-paystack-dva-by-order-account';
import type { PaystackDvaAssignment } from '@/lib/payments/reserve-paystack-dva-assignment';
import { GET as catalog } from './catalog/route';
import { GET as lookup } from './order-submissions/route';
import { GET as readOrder } from './orders/[orderId]/route';
import { POST as submit } from './orders/route';
import {
  expectJson,
  fixtureEnabled,
  fixtureSql,
  reconcileAfterCatalogDrift,
  request,
  verifyAcceptedEvidenceReplay,
  verifyCatalogDriftHold,
  verifyConcurrentRetry,
  verifyPartnerTracking,
} from './partner-lifecycle-db.test-support';
import { verifyPartnerIntake } from './partner-lifecycle-intake.test-support';
import { POST as quote } from './quotes/route';

vi.mock('@/lib/api-auth', () => ({
  authenticateApiRequest: async () => ({
    user: { id: '7a100000-0000-4000-8000-000000000101' },
    supabase: createClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL ?? '',
      process.env.BACI_PARTNER_LIFECYCLE_STAFF_JWT ?? ''
    ),
  }),
  getMerchantIdForApiUser: async () => creditMerchantId,
}));
vi.mock('@/lib/csrf', () => ({
  checkCsrfProtection: async () => ({ valid: true }),
}));
vi.mock('@/lib/paystack', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/paystack')>()),
  generatePaymentAccount: async () => ({
    success: true,
    data: {
      account_number: '0000000011',
      account_name: 'Fixture invoice',
      bank_name: 'Fixture Bank',
    },
  }),
}));
// Substitute the provider reservation boundary and persist a synthetic account
// for the real matcher to read through the same relational query.
vi.mock('@/lib/payments/persist-paystack-dva-assignment', () => ({
  persistPaystackDvaAssignment: async (
    supabase: SupabaseClient,
    assignment: PaystackDvaAssignment
  ) => {
    const { error } = await supabase.from('order_payment_accounts').insert({
      order_id: assignment.orderId,
      provider: 'paystack',
      account_number: assignment.accountNumber,
      assignment_customer_email: assignment.customerEmail,
      assignment_customer_email_source: 'verified',
      expires_at: assignment.expiresAt,
    });
    if (error) throw new Error(error.message);
    return null;
  },
}));
vi.mock('@/lib/tenant-rate-limit', () => ({
  checkTenantRateLimitDetailed: async () => ({ verdict: 'allowed' }),
}));
vi.mock('@/app/api/shipping/quotes/resolve-public-merchant-sender', () => ({
  resolvePublicMerchantSender: async () => ({
    ok: true,
    country: 'NG',
    sender: {
      address: '1 Merchant Road',
      phone: '08011112222',
      city: 'Ikeja',
      state: 'Lagos',
      countryCode: 'NG',
    },
  }),
}));
vi.mock('@/lib/shipping', () => ({
  shippingService: {
    getProviderQuotes: async () => [
      {
        id: crypto.randomUUID(),
        provider: 'GIGL',
        currency: 'NGN',
        providerRateId: 'fixture-gig-rate',
        price: 1500,
        providerCost: 1000,
        serviceTier: 'Standard',
        estimatedDays: 2,
        expiresAt: new Date(Date.now() + 600_000),
      },
    ],
  },
}));
vi.mock('./partner-profiles', () => {
  const listings = [
    {
      listing_id: 'fixture-new-phone',
      product_id: '7a100000-0000-4000-8000-000000000011',
      variant_id: null,
      offer_id: null,
      title: 'Fixture new phone',
      image_url: 'https://example.invalid/phone.jpg',
      product_url: 'https://example.invalid/phone',
      product_type: null,
      brand: null,
      condition: 'new',
      condition_label: 'New',
      availability: 'in_stock',
      price_minor: 10600,
      base_price_minor: 10000,
      protection_included: false,
    },
  ];
  return {
    getPartnerProfiles: () => [
      {
        id: 'fixture-api-merchant',
        merchantId: '7a100000-0000-4000-8000-000000000001',
        credentials: [
          { token: tokens.catalog, scopes: ['catalog:read'] },
          { token: tokens.quote, scopes: ['quotes:write'] },
          { token: tokens.order, scopes: ['orders:write', 'orders:read'] },
          { token: tokens.verify, scopes: ['reconciliation:write'] },
        ],
        loadCatalog: async () => ({
          listings,
          stockByListing: new Map([['fixture-new-phone', 10]]),
        }),
        readCatalogSnapshot: async (validator: string | null) => ({
          etag: '"fixture-feed-v1"',
          body:
            validator === '"fixture-feed-v1"'
              ? null
              : JSON.stringify({
                  schema_version: 1,
                  currency: 'NGN',
                  listings,
                }),
        }),
        delivery: {
          carrier: 'GIGL',
          validityMs: 600_000,
          settlementBasis: 'base_plus_delivery',
        },
      },
      {
        id: 'crossrem-ogabassey',
        merchantId: creditMerchantId,
        credentials: [
          { token: tokens.creditQuote, scopes: ['quotes:write'] },
          {
            token: tokens.creditOrder,
            scopes: ['orders:write', 'orders:read'],
          },
        ],
        loadCatalog: async () => ({
          listings: listings.map((listing) => ({
            ...listing,
            product_id: '7a100000-0000-4000-8000-000000000061',
          })),
          stockByListing: new Map([['fixture-new-phone', 10]]),
        }),
        delivery: {
          carrier: 'GIGL',
          validityMs: 600_000,
          settlementBasis: 'base_plus_delivery',
          shipOnCredit: true,
        },
      },
      {
        id: 'fixture-api-other-connection',
        merchantId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
        credentials: [{ token: tokens.other, scopes: ['orders:read'] }],
      },
    ],
  };
});
const creditMerchantId = '6b5cb8a4-5575-456c-b936-8cdfae30db74';
const tokens = {
  creditQuote: 'fixture-crossrem-lifecycle-quote-token-000001',
  creditOrder: 'fixture-crossrem-lifecycle-order-token-000001',
  catalog: 'fixture-merchant-lifecycle-catalog-token-000001',
  quote: 'fixture-merchant-lifecycle-quote-token-00000001',
  order: 'fixture-merchant-lifecycle-order-token-00000001',
  verify: 'fixture-merchant-lifecycle-verifier-token-00001',
  other: 'fixture-merchant-lifecycle-other-token-00000001',
};

describe.runIf(fixtureEnabled)(
  'partner API lifecycle with real database',
  () => {
    beforeEach(() => {
      const fixtureBase = process.env.NEXT_PUBLIC_SUPABASE_URL;
      if (!fixtureBase || !/^http:\/\/127\.0\.0\.1:\d+$/.test(fixtureBase)) {
        throw new Error('Partner lifecycle requires a local PostgREST address');
      }
      const fetchOriginal = globalThis.fetch;
      vi.stubGlobal(
        'fetch',
        async (input: RequestInfo | URL, init?: RequestInit) => {
          const url = new URL(String(input));
          if (
            url.origin !== fixtureBase ||
            !url.pathname.startsWith('/rest/v1/')
          ) {
            throw new Error(
              'Unexpected outbound request in partner lifecycle fixture'
            );
          }
          url.pathname = url.pathname.slice('/rest/v1'.length);
          return fetchOriginal(url, init);
        }
      );
    });

    afterEach(() => vi.unstubAllGlobals());

    it('imports a listing, quotes, reconciles one paid order and exposes its waybill to its connection', async () => {
      const feedPath = 'partners/v1/catalog';
      const feed = await catalog(request(feedPath, tokens.catalog));
      const validator = feed.headers.get('ETag');
      const { listings } = await expectJson(feed, 200, 'GET /catalog');
      const unchanged = await catalog(
        request(feedPath, tokens.catalog, undefined, {
          'If-None-Match': validator ?? '',
        })
      );
      expect(unchanged.status).toBe(304);
      expect(unchanged.headers.get('ETag')).toBe(validator);
      expect(await unchanged.text()).toBe('');

      const quoted = await expectJson(
        await quote(
          request('partners/v1/quotes', tokens.quote, {
            items: [{ listing_id: listings[0].listing_id, quantity: 2 }],
            destination: {
              address_line1: '10 Buyer Road',
              city: 'Ikeja',
              state: 'Lagos',
              country_code: 'NG',
            },
          })
        ),
        201,
        'POST /quotes'
      );
      expect(quoted).toMatchObject({
        delivery_minor: 150000,
        subtotal_minor: 21200,
        tax_minor: 1500,
        total_minor: 172700,
      });

      expect(quoted.quote_id).toMatch(/^[a-f0-9-]{36}$/);
      const capturedAt = new Date().toISOString();
      // Advance the stored expiry in the disposable DB to exercise a late delivery.
      const expiredAt = fixtureSql(`
        UPDATE private.partner_delivery_quotes SET expires_at = clock_timestamp()
        WHERE id = '${quoted.quote_id}'
        RETURNING to_json(expires_at) #>> '{}';
      `);
      const partnerOrderId = 'lifecycle-order';
      const orderPayload = {
        quote_id: quoted.quote_id,
        partner_order_id: partnerOrderId,
        recipient: {
          name: 'Fixture Buyer',
          phone: '+2348000000000',
          email: 'buyer@example.invalid',
        },
        payment: {
          source: 'fixture',
          reference: 'lifecycle-capture',
          amount_minor: quoted.total_minor,
          currency: 'NGN',
        },
      };
      const { pending, purchase } = await verifyPartnerIntake(
        tokens.order,
        orderPayload
      );
      expect(pending.status).toBe('pending_verification');
      const receiptPath = `partners/v1/order-submissions?partner_order_id=${partnerOrderId}`;
      expect(
        (
          await expectJson(
            await lookup(request(receiptPath, tokens.order)),
            200,
            'GET /order-submissions'
          )
        ).submission_id
      ).toBe(pending.submission_id);
      expect((await lookup(request(receiptPath, tokens.other))).status).toBe(
        404
      );

      const reconcilePath = 'internal/partner-order-reconciliation';
      const evidence = {
        submission_id: pending.submission_id,
        quote_id: quoted.quote_id,
        partner_order_id: partnerOrderId,
        capture: {
          ...orderPayload.payment,
          provider_account: 'fixture-provider-account',
          captured_at: capturedAt,
        },
        settlement: {
          source: 'fixture_payout',
          settlement_account: 'fixture-merchant-account',
          payout_reference: 'fixture-payout',
          allocation_reference: 'fixture-allocation',
          amount_minor: 171500,
          currency: 'NGN',
          settled_at: new Date().toISOString(),
        },
      };
      expect(
        (await reconcile(request(reconcilePath, tokens.order, evidence))).status
      ).toBe(404);
      await expectJson(
        await reconcile(
          request(reconcilePath, tokens.verify, {
            ...evidence,
            capture: { ...evidence.capture, captured_at: expiredAt },
          })
        ),
        400
      );
      const held = await expectJson(
        await reconcile(
          request(reconcilePath, tokens.verify, {
            ...evidence,
            settlement: { ...evidence.settlement, amount_minor: 1 },
          })
        ),
        202
      );
      expect(held.hold_reason).toBe('SETTLEMENT_REVIEW_REQUIRED');
      expect(fixtureSql('SELECT count(*) FROM public.orders;')).toBe('0');

      const accepted = await verifyConcurrentRetry(
        () => reconcile(request(reconcilePath, tokens.verify, evidence)),
        200
      );
      expect(accepted.receipt.status).toBe('accepted');
      await verifyAcceptedEvidenceReplay(tokens.verify, evidence);
      const { order_id: orderId } = accepted.receipt;
      expect(orderId).toMatch(/^[a-f0-9-]{36}$/);
      expect(
        (await expectJson(await purchase(), 200, 'POST /orders')).order_id
      ).toBe(orderId);
      expect(
        fixtureSql(`
      SELECT count(*) FROM public.orders;
      SELECT count(*) FROM public.transactions WHERE gateway = 'partner_settlement' AND amount = 1715;
      SELECT stock_quantity FROM public.products WHERE id = '7a100000-0000-4000-8000-000000000011';
    `)
      ).toBe('1\n1\n8');

      await verifyPartnerTracking(orderId, tokens);
      await verifyCatalogDriftHold(quoted.quote_id, (id) =>
        reconcileAfterCatalogDrift(tokens, id, orderPayload, evidence)
      );
    }, 20_000);
    it('hands off a CrossRem order, ships on credit and completes an exact naira invoice payment', async () => {
      const creditQuote = async () =>
        expectJson(
          await quote(
            request('partners/v1/quotes', tokens.creditQuote, {
              items: [{ listing_id: 'fixture-new-phone', quantity: 2 }],
              destination: {
                address_line1: '10 Buyer Road',
                city: 'Ikeja',
                state: 'Lagos',
                country_code: 'NG',
              },
            })
          ),
          201,
          'POST /quotes'
        );
      const quoted = await creditQuote();
      const credit = {
        quote_id: quoted.quote_id,
        partner_order_id: 'crossrem-fixture-order',
        settlement_method: 'ship_on_credit',
        square_payment_reference: 'square-fixture-capture',
        recipient: {
          name: 'Fixture Buyer',
          phone: '+2348000000000',
          email: 'buyer@example.invalid',
        },
      };
      const send = (body = credit, key = 'crossrem-credit-fixture-00001') =>
        submit(
          request('partners/v1/orders', tokens.creditOrder, body, {
            'Idempotency-Key': key,
          })
        );
      const results = await Promise.all([send(), send()]);
      const receipt = await expectJson(results[0], 200, 'POST /orders');
      const replay = await expectJson(results[1], 200, 'POST /orders');
      expect(replay.order_id).toBe(receipt.order_id);
      expect(receipt.order_id).toMatch(/^[a-f0-9-]{36}$/);
      const orderId = String(receipt.order_id);
      expect(
        fixtureSql(`SELECT payment_status, is_credit_order, total::numeric(10,2), billing_company_name,
        purchase_order_reference FROM public.orders WHERE id = '${orderId}'`)
      ).toBe('unpaid|f|1715.00|CrossRem LLC|crossrem-fixture-order');
      const secondQuote = await creditQuote();
      expect(secondQuote.quote_id).toMatch(/^[a-f0-9-]{36}$/);
      expect(
        (
          await send(
            {
              ...credit,
              quote_id: secondQuote.quote_id,
              partner_order_id: 'crossrem-duplicate',
            },
            'crossrem-credit-fixture-00002'
          )
        ).status
      ).toBe(409);
      fixtureSql(`
        UPDATE private.partner_delivery_quotes SET expires_at = clock_timestamp()
        WHERE id = '${secondQuote.quote_id}';
      `);
      const expired = await send(
        {
          ...credit,
          quote_id: secondQuote.quote_id,
          partner_order_id: 'crossrem-expired',
          square_payment_reference: 'square-expired-capture',
        },
        'crossrem-credit-fixture-00003'
      );
      expect(await expectJson(expired, 409, 'POST /orders')).toMatchObject({
        error: { code: 'QUOTE_EXPIRED' },
      });

      const approved = await shipOnCredit(
        new NextRequest(
          'https://example.invalid/api/orders/fixture/ship-on-credit',
          {
            method: 'POST',
            body: JSON.stringify({ credit_notes: 'CrossRem invoice' }),
          }
        ),
        { params: Promise.resolve({ id: orderId }) }
      );
      expect(
        approved.status,
        JSON.stringify(await approved.clone().json())
      ).toBe(200);
      expect(await approved.json()).toMatchObject({
        order: { is_credit_order: true, shipping_status: 'processing' },
        virtualAccount: { account_number: '0000000011' },
      });
      await verifyPartnerTracking(orderId, {
        order: tokens.creditOrder,
        other: tokens.other,
      });

      const paymentClient = createClient(
        process.env.NEXT_PUBLIC_SUPABASE_URL ?? '',
        process.env.BACI_PARTNER_LIFECYCLE_PAYMENT_JWT ?? ''
      );
      const simulateTransfer = (amount: number) =>
        confirmPaystackDvaByOrderAccount({
          supabase: paymentClient,
          accountNumber: '0000000011',
          gatewayReference: 'fixture-crossrem-naira',
          verifiedAmount: { amount, currency: 'NGN' },
          paystackResponse: {
            customer: { email: credit.recipient.email },
            paid_at: new Date().toISOString(),
          },
        });
      expect(await simulateTransfer(1714)).toEqual({ kind: 'none' });
      const payment = await simulateTransfer(1715);
      expect(payment).toMatchObject({
        kind: 'match',
        transaction: { order_id: orderId },
      });
      if (payment.kind !== 'match')
        throw new Error('Synthetic payment was not matched');
      const transactionId = payment.transaction.id;
      expect(transactionId).toMatch(/^[a-f0-9-]{36}$/);

      expect(
        fixtureSql(`
        SET request.jwt.claims = '{"role":"service_role"}';
        SELECT public.complete_order_gateway_payment('${transactionId}',
          '${orderId}', NULL, 'fixture-transfer', NULL)->>'payment_status';
        SELECT public.complete_order_gateway_payment('${transactionId}',
          '${orderId}', NULL, 'fixture-transfer', NULL)->>'already_completed';
        SELECT amount_paid = total, shipping_status,
          (SELECT count(*) FROM public.payment_side_effects WHERE order_id = o.id),
          (SELECT count(*) FROM public.reconciliation_review WHERE order_id = o.id)
        FROM public.orders o WHERE id = '${orderId}';
      `)
      ).toBe('paid\ntrue\nt|shipped|1|0');

      const visibleOrder = await readOrder(
        request(`partners/v1/orders/${orderId}`, tokens.creditOrder),
        { params: Promise.resolve({ orderId }) }
      );
      expect(
        await expectJson(visibleOrder, 200, 'GET /orders/{orderId}')
      ).toMatchObject({
        payment_status: 'paid',
        shipping_status: 'shipped',
      });

      // Accepted credit handoffs remain replayable past the unverified-claim retention window.
      expect(quoted.quote_id).toMatch(/^[a-f0-9-]{36}$/);
      fixtureSql(`
        UPDATE private.partner_delivery_quotes SET created_at = now() - interval '9 days',
          expires_at = now() - interval '8 days' WHERE id = '${quoted.quote_id}';
        UPDATE private.partner_order_submissions SET received_at = now() - interval '9 days'
          WHERE quote_id = '${quoted.quote_id}';
        SELECT private.expire_unverified_partner_submissions();
      `);
      expect(await expectJson(await send(), 200, 'POST /orders')).toMatchObject(
        { order_id: orderId }
      );
    });
  }
);
