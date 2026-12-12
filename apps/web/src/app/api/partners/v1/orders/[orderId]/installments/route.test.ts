import '../../../partner-lifecycle-transport.test-support';
import '../../../partner-credit-lifecycle.test-support';

import { createClient } from '@supabase/supabase-js';
import { NextRequest } from 'next/server';
import { describe, expect, it, vi } from 'vitest';
import { POST as confirmOrder } from '@/app/api/orders/[id]/confirm/route';
import { OGABASSEY_MERCHANT_ID } from '@/config/ogabassey';
import {
  tokens,
  verifyFixtureDvaCreateCount,
  verifyUnpaidInvoiceShippingHold,
} from '../../../partner-credit-lifecycle.test-support';
import {
  expectJson,
  fixtureEnabled,
  fixtureSql,
  request,
  verifyPartnerTracking,
} from '../../../partner-lifecycle-db.test-support';
import { usePartnerLifecycleTransport } from '../../../partner-lifecycle-transport.test-support';
import { POST as quote } from '../../../quotes/route';
import { POST as submit } from '../../route';
import { GET as track } from '../route';
import {
  verifyInstallmentValidity,
  verifyRollbackRetry,
} from './installment-finalizer.test-support';
import { POST as requestInstallment } from './route';

const reserve = vi.hoisted(() =>
  vi.fn(
    async (
      _config: unknown,
      _payload: {
        reference: string;
        walletId: string;
        expectedAmountKobo: number;
        paymentPolicy: string;
      }
    ) => ({
      // Synchronous account details must never be published.
      accountNumber: '9999999999',
    })
  )
);
vi.mock('@/lib/piggyvest/wallet-funding', () => ({
  reservePiggyvestDisposableAccount: reserve,
}));

describe.runIf(fixtureEnabled)('Ogabassey PiggyVest installments', () => {
  usePartnerLifecycleTransport();

  it('reconciles two exact simulated transfers on one invoice with manual shipping', async () => {
    const priced = await expectJson(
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
      201
    );
    const order = await expectJson(
      await submit(
        request(
          'partners/v1/orders',
          tokens.creditOrder,
          {
            quote_id: priced.quote_id,
            partner_order_id: 'crossrem-fixture-piggyvest',
            settlement_method: 'ship_on_credit',
            square_payment_reference: 'square-fixture-piggyvest',
            recipient: {
              name: 'Fixture Buyer',
              phone: '+2348000000000',
              email: 'pvi@example.invalid',
            },
          },
          { 'Idempotency-Key': 'crossrem-piggyvest-order-0001' }
        )
      ),
      200
    );
    expect(order.invoice_payment).toMatchObject({
      total_minor: 171500,
      provider: 'piggyvest',
      account: null,
    });
    verifyFixtureDvaCreateCount(0);
    const orderId = String(order.order_id);
    await verifyUnpaidInvoiceShippingHold(orderId);
    const route = `partners/v1/orders/${orderId}`;
    const context = { params: Promise.resolve({ orderId }) };
    const installment = (
      amount: number,
      key: string,
      token = tokens.creditOrder
    ) =>
      requestInstallment(
        request(
          `${route}/installments`,
          token,
          { amount_minor: amount },
          { 'Idempotency-Key': key }
        ),
        context
      );
    const read = async () =>
      expectJson(await track(request(route, tokens.creditOrder), context), 200);
    const paymentClient = createClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL ?? '',
      process.env.BACI_PARTNER_LIFECYCLE_PAYMENT_JWT ?? ''
    );
    const attach = async (index: number, number: string) => {
      const payload = reserve.mock.calls[index]?.[1];
      if (!payload)
        throw new Error('Fixture did not reserve an installment account');
      expect(payload.paymentPolicy).toBe('EXACT_ONLY');
      const { data, error } = await paymentClient.rpc(
        'attach_piggyvest_order_account',
        {
          p_reference: payload.reference,
          p_wallet_identifier: payload.walletId,
          p_account_number: number,
          p_account_name: index === 0 ? null : 'Fixture invoice',
          p_bank_name: index === 0 ? null : 'Fixture Bank',
          p_provider_reference: `fixture-assignment-${index}`,
        }
      );
      expect(error).toBeNull();
      expect(data).toBe('attached');
    };
    const receive = async (
      number: string,
      amount: number,
      reference: string
    ) => {
      const result = await paymentClient.rpc(
        'claim_piggyvest_order_account_inflow',
        {
          p_account_number: number,
          p_amount_kobo: amount,
          p_reference: reference,
          p_merchant_id: OGABASSEY_MERCHANT_ID,
        }
      );
      expect(result.error).toBeNull();
      return result.data;
    };
    // Import after the fixture has registered its finalizer.
    const { confirmReceivedPiggyvestOrderPayments } = await import(
      '@/lib/piggyvest/order-account-confirm'
    );
    const settle = () =>
      confirmReceivedPiggyvestOrderPayments({
        supabase: paymentClient,
        scheduleAfter: () => {},
      });

    const depositMinor = process.env.BACI_FIXTURE_EVEN_INSTALLMENTS
      ? 85750
      : 68600;
    const balanceMinor = 171500 - depositMinor;
    const deposit = 'piggyvest-fixture-deposit';
    const balance = 'piggyvest-fixture-balance';
    expect(
      (await installment(depositMinor, deposit, tokens.other)).status
    ).toBe(403);
    expect((await installment(171501, deposit)).status).toBe(409);
    for (const pending of await Promise.all([
      installment(depositMinor, deposit),
      installment(depositMinor, deposit),
    ])) {
      expect(await expectJson(pending, 202)).toMatchObject({
        status: 'pending',
        amount_minor: depositMinor,
      });
    }
    expect(reserve).toHaveBeenCalledTimes(1);
    expect((await installment(70000, deposit)).status).toBe(409);
    expect((await installment(balanceMinor, balance)).status).toBe(409);
    verifyInstallmentValidity(orderId, depositMinor, 'requested');
    await attach(0, '1000000001');
    verifyInstallmentValidity(orderId, depositMinor, 'active');
    expect(
      await expectJson(await installment(depositMinor, deposit), 200)
    ).toMatchObject({
      status: 'active',
      amount_minor: depositMinor,
      account: {
        account_number: '1000000001',
        account_name: 'Account',
        bank_name: 'Bank transfer',
      },
    });
    expect(
      await receive('1000000001', depositMinor - 1, 'fixture-inexact-pvb')
    ).toMatchObject({ reason: 'amount_mismatch' });
    expect(
      await receive('1000000001', depositMinor, 'fixture-deposit-pvb')
    ).toMatchObject({ outcome: 'received' });
    expect(
      await receive('1000000001', depositMinor, 'fixture-deposit-pvb')
    ).toMatchObject({ outcome: 'duplicate' });
    expect(await settle()).toMatchObject({
      confirmed: 1,
      failed: 0,
      reviewed: 0,
    });
    expect(await settle()).toMatchObject({ confirmed: 0 });
    expect(
      await receive('1000000001', balanceMinor, 'fixture-reuse-pvb')
    ).toMatchObject({ outcome: 'review', reason: 'not_active' });
    expect(await read()).toMatchObject({
      order_id: orderId,
      payment_status: 'partially_paid',
      shipping_status: 'pending',
      invoice_payment: {
        amount_paid_minor: depositMinor,
        balance_minor: balanceMinor,
        account: null,
      },
    });
    const shipped = await confirmOrder(
      new NextRequest('https://example.invalid/confirm', {
        method: 'POST',
        body: '{}',
      }),
      { params: Promise.resolve({ id: orderId }) }
    );
    expect(shipped.status).toBe(200);
    await verifyPartnerTracking(orderId, {
      order: tokens.creditOrder,
      other: tokens.other,
    });
    fixtureSql(
      `UPDATE public.orders SET shipping_status = 'delivered' WHERE id = '${orderId}'`
    );
    expect(await read()).toMatchObject({
      invoice_payment: { balance_due_on_delivery: true },
    });

    expect((await installment(balanceMinor, balance)).status).toBe(202);
    expect(reserve).toHaveBeenCalledTimes(2);
    await attach(1, '1000000002');
    expect(
      await expectJson(await installment(balanceMinor, balance), 200)
    ).toMatchObject({
      account: {
        account_number: '1000000002',
        account_name: 'Fixture invoice',
        bank_name: 'Fixture Bank',
      },
      amount_minor: balanceMinor,
    });
    expect(
      await receive('1000000002', balanceMinor, 'fixture-balance-pvb')
    ).toMatchObject({ outcome: 'received' });
    if (process.env.BACI_FIXTURE_EVEN_INSTALLMENTS) {
      expect(await settle()).toMatchObject({ failed: 1, reviewed: 0 });
      verifyRollbackRetry(orderId);
    }
    expect(await settle()).toMatchObject({
      confirmed: 1,
      failed: 0,
      reviewed: 0,
    });
    expect(
      await receive('1000000002', balanceMinor, 'fixture-balance-pvb')
    ).toMatchObject({ outcome: 'duplicate' });
    expect(await read()).toMatchObject({
      order_id: orderId,
      payment_status: 'paid',
      shipping_status: 'delivered',
      invoice_payment: {
        amount_paid_minor: 171500,
        balance_minor: 0,
        account: null,
      },
    });
    expect(
      fixtureSql(`
      SELECT count(*) FROM public.piggyvest_order_account_requests WHERE order_id = '${orderId}' AND status = 'paid';
      SELECT count(*) FROM public.transactions WHERE order_id = '${orderId}' AND gateway = 'piggyvest' AND status = 'completed';
      SELECT count(*) FROM public.order_payment_accounts WHERE order_id = '${orderId}';
      SELECT count(*), sum(gross_amount) FROM public.merchant_settlements WHERE source_id = '${orderId}'
        AND gateway = 'piggyvest' AND status = 'direct' AND wallet_id IS NULL;
    `)
    ).toBe('2\n2\n0\n2|1715.00');
  });
});
