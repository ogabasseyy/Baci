import './partner-lifecycle-transport.test-support';
import './partner-credit-lifecycle.test-support';
import { NextRequest } from 'next/server';
import { describe, expect, it, vi } from 'vitest';
import { POST as shipOnCredit } from '@/app/api/orders/[id]/ship-on-credit/route';
import { GET as readSubmission } from './order-submissions/route';
import { GET as readOrder } from './orders/[orderId]/route';
import { POST as submit } from './orders/route';
import {
  expireFixtureInvoiceAccount,
  simulatedCreditPayments,
  submitConcurrentInvoiceRequests,
  tokens,
  verifyFixtureDvaCreateCount,
  verifyInstallmentSurvivesCleanup,
  verifyUnpaidInvoiceShippingHold,
} from './partner-credit-lifecycle.test-support';
import {
  expectJson,
  fixtureEnabled,
  fixtureSql,
  request,
  verifyPartnerTracking,
} from './partner-lifecycle-db.test-support';
import { usePartnerLifecycleTransport } from './partner-lifecycle-transport.test-support';
import { POST as quote } from './quotes/route';

type OgabasseyConfig = typeof import('@/config/ogabassey');

vi.mock('@/config/ogabassey', async (importOriginal) => ({
  ...(await importOriginal<OgabasseyConfig>()),
  OGABASSEY_MERCHANT_ID: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
}));
describe.runIf(fixtureEnabled)(
  'CrossRem credit lifecycle with real database',
  () => {
    usePartnerLifecycleTransport();

    it('settles a CrossRem invoice in two installments with manual shipping between them', async () => {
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
      const rejectedQuote = await creditQuote();
      fixtureSql(`
        UPDATE private.partner_delivery_quotes SET snapshot = snapshot - 'merchant_payable_minor'
        WHERE id = '${rejectedQuote.quote_id}';
      `);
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
      const rejected = await send(
        { ...credit, quote_id: rejectedQuote.quote_id },
        'crossrem-credit-fixture-rejected'
      );
      expect(await expectJson(rejected, 409, 'POST /orders')).toMatchObject({
        error: { code: 'ORDER_REVIEW_REQUIRED' },
      });
      expect(
        fixtureSql(`SELECT count(*) FROM private.partner_order_submissions
          WHERE quote_id = '${rejectedQuote.quote_id}'`)
      ).toBe('0');
      // The rejected transaction rolled back its claim on the Square capture.
      const results = await submitConcurrentInvoiceRequests(send);
      const receipt = await expectJson(results[0], 200, 'POST /orders');
      const replay = await expectJson(results[1], 200, 'POST /orders');
      expect(replay.order_id).toBe(receipt.order_id);
      const paddedReplay = await send({
        ...credit,
        square_payment_reference: ` ${credit.square_payment_reference} `,
      });
      const paddedReceipt = await expectJson(paddedReplay, 200, 'POST /orders');
      expect(paddedReceipt.order_id).toBe(receipt.order_id);
      const orderId = String(receipt.order_id);
      expect(paddedReceipt).toMatchObject({
        invoice_payment: {
          total_minor: 171500,
          amount_paid_minor: 0,
          balance_minor: 171500,
          account: { account_number: '0000000011' },
        },
      });
      const lookup = await readSubmission(
        request(
          'partners/v1/order-submissions?partner_order_id=crossrem-fixture-order',
          tokens.creditOrder
        )
      );
      expect(
        await expectJson(lookup, 200, 'GET /order-submissions')
      ).toMatchObject({
        status: 'accepted',
        order_id: orderId,
      });
      expect(
        fixtureSql(`SELECT payment_status, is_credit_order, total::numeric(10,2), billing_company_name,
      purchase_order_reference FROM public.orders WHERE id = '${orderId}'`)
      ).toBe('unpaid|f|1715.00|CrossRem LLC|crossrem-fixture-order');
      const secondQuote = await creditQuote();
      const duplicate = await send(
        {
          ...credit,
          quote_id: secondQuote.quote_id,
          partner_order_id: 'crossrem-duplicate',
        },
        'crossrem-credit-fixture-00002'
      );
      expect(await expectJson(duplicate, 409, 'POST /orders')).toMatchObject({
        error: { code: 'ORDER_CONFLICT' },
      });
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
      const approve = () =>
        shipOnCredit(
          new NextRequest(
            'https://example.invalid/api/orders/fixture/ship-on-credit',
            {
              method: 'POST',
              body: JSON.stringify({ credit_notes: 'CrossRem invoice' }),
            }
          ),
          { params: Promise.resolve({ id: orderId }) }
        );
      expect(await expectJson(await approve(), 409)).toMatchObject({
        code: 'PARTNER_INVOICE_PAYMENT_REQUIRED',
      });
      await verifyUnpaidInvoiceShippingHold(orderId);
      const readInvoice = async () =>
        expectJson(
          await readOrder(
            request(`partners/v1/orders/${orderId}`, tokens.creditOrder),
            {
              params: Promise.resolve({ orderId }),
            }
          ),
          200
        );
      const { simulateTransfer, applyInstallment } = simulatedCreditPayments(
        credit.recipient.email
      );
      const depositMinor = process.env.BACI_FIXTURE_EVEN_INSTALLMENTS
        ? 85750
        : 68600;
      const balanceMinor = 171500 - depositMinor;
      const deposit = await simulateTransfer(
        depositMinor / 100,
        'fixture-crossrem-deposit'
      );
      expect(deposit.kind).toBe('match');
      if (deposit.kind !== 'match') throw new Error('Deposit was not matched');
      expect(
        fixtureSql(`
        BEGIN;
        SET LOCAL request.jwt.claims = '{"role":"service_role"}';
        UPDATE public.transactions SET amount = 1714.99 WHERE id = '${deposit.transaction.id}';
        SELECT public.complete_merchant_invoice_partial_payment_v1(
          '${deposit.transaction.id}', '${orderId}', 'fixture-short', 0, 0
        )->>'outcome';
        SELECT payment_status, round((total - amount_paid) * 100) FROM public.orders WHERE id = '${orderId}';
        ROLLBACK;
      `)
      ).toBe('partial_recorded\npartially_paid|1');
      for (let attempt = 0; attempt < 2; attempt += 1) {
        expect(
          await applyInstallment(
            deposit.transaction,
            'fixture-crossrem-deposit'
          )
        ).toMatchObject({ kind: 'processed' });
      }
      expect(await readInvoice()).toMatchObject({
        payment_status: 'partially_paid',
        shipping_status: 'pending',
        invoice_payment: {
          amount_paid_minor: depositMinor,
          balance_minor: balanceMinor,
        },
      });
      const approved = await approve();
      expect(
        approved.status,
        JSON.stringify(await approved.clone().json())
      ).toBe(200);
      expect(await approved.json()).toMatchObject({
        order: { is_credit_order: true, shipping_status: 'processing' },
        virtualAccount: { account_number: '0000000011' },
      });
      verifyFixtureDvaCreateCount(1);
      await verifyPartnerTracking(orderId, {
        order: tokens.creditOrder,
        other: tokens.other,
      });
      verifyInstallmentSurvivesCleanup(orderId);
      fixtureSql(`
        UPDATE public.orders SET shipping_status = 'delivered'
        WHERE id = '${orderId}';
      `);
      expireFixtureInvoiceAccount(orderId);
      expect(await readInvoice()).toMatchObject({
        shipping_status: 'delivered',
        invoice_payment: {
          account: null,
          balance_minor: balanceMinor,
          balance_due_on_delivery: true,
        },
      });
      expect(await expectJson(await send(), 200)).toMatchObject({
        order_id: orderId,
        invoice_payment: {
          balance_minor: balanceMinor,
          account: { account_number: '0000000011' },
        },
      });
      const payment = await simulateTransfer(
        balanceMinor / 100,
        'fixture-crossrem-balance'
      );
      expect(payment).toMatchObject({
        kind: 'match',
        transaction: { order_id: orderId },
      });
      if (payment.kind !== 'match')
        throw new Error('Synthetic payment was not matched');
      expect(
        await applyInstallment(payment.transaction, 'fixture-crossrem-balance')
      ).toEqual({ kind: 'none' });
      const transactionId = payment.transaction.id;
      expect(transactionId).toMatch(/^[a-f0-9-]{36}$/);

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

      const visibleOrder = await readOrder(
        request(`partners/v1/orders/${orderId}`, tokens.creditOrder),
        { params: Promise.resolve({ orderId }) }
      );
      expect(
        await expectJson(visibleOrder, 200, 'GET /orders/{orderId}')
      ).toMatchObject({
        payment_status: 'paid',
        shipping_status: 'delivered',
        invoice_payment: {
          amount_paid_minor: 171500,
          balance_minor: 0,
          account: null,
        },
      });

      // Accepted credit handoffs remain replayable past the unverified-claim retention window.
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
