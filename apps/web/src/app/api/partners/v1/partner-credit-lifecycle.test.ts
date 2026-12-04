import './partner-lifecycle-transport.test-support';
import './partner-credit-lifecycle.test-support';
import { createClient } from '@supabase/supabase-js';
import { NextRequest } from 'next/server';
import { describe, expect, it } from 'vitest';
import { POST as shipOnCredit } from '@/app/api/orders/[id]/ship-on-credit/route';
import { confirmPaystackDvaByOrderAccount } from '@/lib/payments/confirm-paystack-dva-by-order-account';
import { GET as readSubmission } from './order-submissions/route';
import { GET as readOrder } from './orders/[orderId]/route';
import { POST as submit } from './orders/route';
import { tokens } from './partner-credit-lifecycle.test-support';
import {
  expectJson,
  fixtureEnabled,
  fixtureSql,
  request,
  verifyPartnerTracking,
} from './partner-lifecycle-db.test-support';
import { usePartnerLifecycleTransport } from './partner-lifecycle-transport.test-support';
import { POST as quote } from './quotes/route';

describe.runIf(fixtureEnabled)(
  'CrossRem credit lifecycle with real database',
  () => {
    usePartnerLifecycleTransport();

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
      const rejectedQuote = await creditQuote();
      expect(rejectedQuote.quote_id).toMatch(/^[a-f0-9-]{36}$/);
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
      const results = await Promise.all([send(), send()]);
      const receipt = await expectJson(results[0], 200, 'POST /orders');
      const replay = await expectJson(results[1], 200, 'POST /orders');
      expect(replay.order_id).toBe(receipt.order_id);
      const paddedReplay = await send({
        ...credit,
        square_payment_reference: ` ${credit.square_payment_reference} `,
      });
      expect(await expectJson(paddedReplay, 200, 'POST /orders')).toMatchObject(
        {
          order_id: receipt.order_id,
        }
      );
      expect(receipt.order_id).toMatch(/^[a-f0-9-]{36}$/);
      const orderId = String(receipt.order_id);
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
      expect(secondQuote.quote_id).toMatch(/^[a-f0-9-]{36}$/);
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
      ).toBe('unpaid\ncancelled\nunpaid');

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
