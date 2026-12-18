import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { NextRequest } from 'next/server';
import { expect, vi } from 'vitest';
import { POST as confirmOrder } from '@/app/api/orders/[id]/confirm/route';
import { normalizeAgenticPaystackDvaTransaction } from '@/lib/agentic/paystack-dva-transaction';
import { confirmPaystackDvaByOrderAccount } from '@/lib/payments/confirm-paystack-dva-by-order-account';
import { processMerchantInvoicePartialPayment } from '@/lib/payments/process-merchant-invoice-partial-payment';
import type { PaystackDvaAssignment } from '@/lib/payments/reserve-paystack-dva-assignment';
import type * as PaystackModule from '@/lib/paystack';
import { fixtureSql } from './partner-lifecycle-db.test-support';
import type * as PartnerProfilesModule from './partner-profiles';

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
const fixtureGeneratePaymentAccount = vi.hoisted(() =>
  vi.fn(async () => {
    await new Promise((resolve) => setTimeout(resolve, 250));
    return {
      success: true,
      data: {
        account_number: '0000000011',
        account_name: 'Fixture invoice',
        bank_name: 'Fixture Bank',
      },
    };
  })
);
vi.mock('@/lib/paystack', async (importOriginal) => ({
  ...(await importOriginal<typeof PaystackModule>()),
  generatePaymentAccount: fixtureGeneratePaymentAccount,
}));
// Substitute the provider reservation boundary and persist a synthetic account
// for the real matcher to read through the same relational query.
vi.mock('@/lib/payments/persist-paystack-dva-assignment', () => ({
  persistPaystackDvaAssignment: async (
    supabase: SupabaseClient,
    assignment: PaystackDvaAssignment
  ) => {
    const { error } = await supabase.from('order_payment_accounts').upsert(
      {
        order_id: assignment.orderId,
        provider: 'paystack',
        account_number: assignment.accountNumber,
        account_name: assignment.accountName,
        bank_name: assignment.bankName,
        assignment_customer_email: assignment.customerEmail,
        assignment_customer_email_source: 'verified',
        expires_at: assignment.expiresAt,
      },
      { onConflict: 'order_id,provider,account_number' }
    );
    if (error) throw new Error(error.message);
    return null;
  },
}));
vi.mock('./partner-profiles', async (importOriginal) => {
  const { getPartnerProfiles } =
    await importOriginal<typeof PartnerProfilesModule>();
  const profile = getPartnerProfiles().find(
    ({ id }) => id === 'crossrem-ogabassey'
  );
  if (!profile) throw new Error('CrossRem partner profile is missing');
  // Preserve the production connection and merchant binding. The real RPC
  // must accept this pair, so the lifecycle test detects SQL allowlist drift.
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
        ...profile,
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
export const tokens = {
  creditQuote: 'fixture-crossrem-lifecycle-quote-token-000001',
  creditOrder: 'fixture-crossrem-lifecycle-order-token-000001',
  other: 'fixture-merchant-lifecycle-other-token-00000001',
};

export function simulatedCreditPayments(customerEmail: string) {
  const paymentClient = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL ?? '',
    process.env.BACI_PARTNER_LIFECYCLE_PAYMENT_JWT ?? ''
  );
  const evidence = {
    customer: { email: customerEmail },
    paid_at: new Date().toISOString(),
    fees: 0,
  };
  const simulateTransfer = (amount: number, reference: string) =>
    confirmPaystackDvaByOrderAccount({
      supabase: paymentClient,
      accountNumber: '0000000011',
      gatewayReference: reference,
      verifiedAmount: { amount, currency: 'NGN' },
      paystackResponse: evidence,
    });
  return {
    simulateTransfer,
    applyInstallment(transaction: unknown, reference: string) {
      return processMerchantInvoicePartialPayment({
        supabase: paymentClient,
        gateway: 'paystack',
        gatewayResponse: evidence,
        reference,
        transaction: normalizeAgenticPaystackDvaTransaction(transaction),
      });
    },
  };
}

export function verifyInstallmentSurvivesCleanup(orderId: string) {
  // Cleanup preserves both the approved credit invoice and the existing
  // Oxygen workflow fence while cancelling ordinary abandoned checkout.
  expect(
    fixtureSql(`
      SET request.jwt.claims = '{"role":"service_role"}';
      UPDATE public.orders SET created_at = now() - interval '4 days'
      WHERE id = '${orderId}';
      INSERT INTO public.orders (id, payment_method, payment_status, created_at)
      VALUES ('7a100000-0000-4000-8000-000000000199', 'paystack', 'unpaid',
        now() - interval '4 days'),
        ('7a100000-0000-4000-8000-000000000198', 'oxygen', 'unpaid',
        now() - interval '4 days');
      INSERT INTO public.oxygen_workflows VALUES ('7a100000-0000-4000-8000-000000000198');
      SET ROLE service_role;
      DO $$ BEGIN PERFORM public.mark_abandoned_orders(72); END $$;
      RESET ROLE;
      SELECT payment_status FROM public.orders WHERE id = '${orderId}';
      SELECT payment_status FROM public.orders
      WHERE id = '7a100000-0000-4000-8000-000000000199';
      SELECT payment_status FROM public.orders
      WHERE id = '7a100000-0000-4000-8000-000000000198';
    `)
  ).toBe('partially_paid\ncancelled\nunpaid');
}

export async function verifyUnpaidInvoiceShippingHold(orderId: string) {
  const response = await confirmOrder(
    new NextRequest('https://example.invalid/api/orders/fixture/confirm', {
      method: 'POST',
      body: '{}',
    }),
    { params: Promise.resolve({ id: orderId }) }
  );
  expect(response.status).toBe(409);
  expect(await response.json()).toMatchObject({
    code: 'PARTNER_INVOICE_PAYMENT_REQUIRED',
  });
  fixtureSql(`
    DO $$
    BEGIN
      UPDATE public.orders SET shipment_booking_lock_token = gen_random_uuid()
      WHERE id = '${orderId}';
      RAISE EXCEPTION 'Unpaid partner order acquired a shipment booking lock';
    EXCEPTION WHEN check_violation THEN
      IF SQLERRM <> 'partner_invoice_payment_required_for_shipping' THEN RAISE; END IF;
    END $$;
  `);
}

export function expireFixtureInvoiceAccount(orderId: string) {
  fixtureSql(`
    UPDATE public.order_payment_accounts SET expires_at = now() - interval '1 second'
    WHERE order_id = '${orderId}' AND provider = 'paystack';
    UPDATE private.partner_invoice_dva_claims SET expires_at = now() - interval '1 second'
    WHERE order_id = '${orderId}';
  `);
}

export async function submitConcurrentInvoiceRequests(
  send: () => Promise<Response>
) {
  const responses = await Promise.all([send(), send()]);
  verifyFixtureDvaCreateCount(1);
  return responses;
}

export function verifyFixtureDvaCreateCount(count: number) {
  expect(fixtureGeneratePaymentAccount).toHaveBeenCalledTimes(count);
}

export function verifyFinalInvoiceBalance(
  orderId: string,
  transactionId: string
) {
  // A concurrent credit after the first RPC changes the balance before finalization.
  for (const increase of [1, 0.01]) {
    expect(
      fixtureSql(`
            BEGIN;
            SET LOCAL request.jwt.claims = '{"role":"service_role"}';
            UPDATE public.orders SET amount_paid = amount_paid + ${increase} WHERE id = '${orderId}';
            SELECT public.complete_order_gateway_payment('${transactionId}',
              '${orderId}', NULL, 'fixture-transfer', NULL)->>'error_code';
            SELECT payment_status, amount_paid < total,
              (SELECT count(*) FROM public.reconciliation_review WHERE txn_id = '${transactionId}')
            FROM public.orders WHERE id = '${orderId}';
            ROLLBACK;
          `)
    ).toBe('MERCHANT_INVOICE_PARTIAL_BALANCE_CHANGED\npartially_paid|t|1');
  }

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
  ).toBe('paid\ntrue\nt|delivered|1|0');
}

export function verifyOneKoboShortDeposit(
  orderId: string,
  transactionId: string
) {
  expect(
    fixtureSql(`
        BEGIN;
        SET LOCAL request.jwt.claims = '{"role":"service_role"}';
        UPDATE public.transactions SET amount = 1714.99 WHERE id = '${transactionId}';
        SELECT public.complete_merchant_invoice_partial_payment_v1(
          '${transactionId}', '${orderId}', 'fixture-short', 0, 0
        )->>'outcome';
        SELECT payment_status, round((total - amount_paid) * 100) FROM public.orders WHERE id = '${orderId}';
        ROLLBACK;
      `)
  ).toBe('partial_recorded\npartially_paid|1');
}
