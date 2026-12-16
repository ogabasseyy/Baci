import type { SupabaseClient } from '@supabase/supabase-js';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { OrderWalletFundingIntent } from '@/lib/order-wallet-funding-intent-types';
import type { PaidOrderSideEffectTransaction } from '@/lib/payments/paid-order-side-effect-types';
import { runWalletFundedPaidOrderSideEffects } from '@/lib/payments/wallet-funded-order-side-effects';

const mocks = vi.hoisted(() => ({
  captureServerEvent: vi.fn(),
  fetchPaidOrder: vi.fn(),
  getWalletFundedOrderAllocatedGatewayFee: vi.fn(),
  runPaidOrderSideEffects: vi.fn(),
}));

vi.mock('@/lib/posthog/server', () => ({
  captureServerEvent: (...args: unknown[]) => mocks.captureServerEvent(...args),
}));
vi.mock('@/lib/payments/order-wallet-funding-queries', () => ({
  fetchPaidOrder: mocks.fetchPaidOrder,
}));
vi.mock('@/lib/payments/run-paid-order-side-effects', () => ({
  runPaidOrderSideEffects: mocks.runPaidOrderSideEffects,
}));
vi.mock('@/lib/payments/wallet-funded-order-fee-allocation', () => ({
  getWalletFundedOrderAllocatedGatewayFee:
    mocks.getWalletFundedOrderAllocatedGatewayFee,
}));

const intent: OrderWalletFundingIntent = {
  createdAt: '2026-12-16T08:00:00.000Z',
  currency: 'NGN',
  customerId: 'customer-1',
  debitedAmount: 0,
  excessAmount: 0,
  expectedAmount: 20_000,
  expiresAt: '2026-12-16T08:30:00.000Z',
  fundedAmount: 0,
  id: 'intent-1',
  idempotencyKey: 'order-wallet-funding:order-1:test',
  lastGatewayReference: null,
  lastTransactionId: null,
  merchantId: 'merchant-1',
  orderId: 'order-1',
  provider: 'paystack',
  status: 'funded',
  targetOrderAmount: 20_000,
  walletBalanceSnapshot: 0,
  walletPaymentAccountId: 'wallet-account-1',
};

const orderTransaction: PaidOrderSideEffectTransaction = {
  amount: 20_000,
  gateway_reference: 'WALLET-DVA-ORDER-order-1',
  id: 'transaction-1',
  merchant_id: 'merchant-1',
  order_id: 'order-1',
};

describe('runWalletFundedPaidOrderSideEffects telemetry', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.captureServerEvent.mockResolvedValue(true);
    mocks.getWalletFundedOrderAllocatedGatewayFee.mockResolvedValue(200);
    mocks.runPaidOrderSideEffects.mockResolvedValue(undefined);
  });

  it('emits payment_completed with deterministic timestamp for wallet-funded DVA settlement', async () => {
    mocks.fetchPaidOrder.mockResolvedValue({
      ad_tracking: { posthog_distinct_id: 'ph-dva-anon-1' },
      currency: 'NGN',
      customer_id: 'customer-1',
      id: 'order-1',
      merchant_id: 'merchant-1',
      order_number: 'ORD-DVA-1',
      payment_method: 'bank_transfer',
      payment_status: 'paid',
      shipping_status: 'processing',
      source: 'online_store',
      subtotal: 20_000,
      total: 20_000,
    });

    await runWalletFundedPaidOrderSideEffects({
      gatewayFee: 300,
      gatewayReference: 'dva-ref-1',
      gatewayResponse: { paid_at: '2026-12-16T08:15:00.000Z' },
      intent,
      orderId: 'order-1',
      orderTransaction,
      scheduleAfter: vi.fn(),
      supabase: {} as SupabaseClient,
    });

    expect(mocks.captureServerEvent).toHaveBeenCalledWith(
      'payment_completed',
      expect.objectContaining({
        $insert_id: 'payment_completed:order-1',
        order_id: 'order-1',
        payment_intent: 'pay_now',
        payment_method: 'bank_transfer',
        payment_status: 'paid',
        reference: 'dva-ref-1',
        total: 20_000,
      }),
      'ph-dva-anon-1',
      expect.any(String),
      new Date('2026-12-16T08:15:00.000Z')
    );
  });

  it('still completes side effects when PostHog capture rejects', async () => {
    mocks.fetchPaidOrder.mockResolvedValue({
      id: 'order-1',
      merchant_id: 'merchant-1',
      payment_status: 'paid',
      subtotal: 20_000,
      total: 20_000,
    });
    mocks.captureServerEvent.mockRejectedValueOnce(new Error('network error'));

    await expect(
      runWalletFundedPaidOrderSideEffects({
        gatewayFee: 300,
        gatewayReference: 'dva-ref-1',
        gatewayResponse: { paid_at: '2026-12-16T08:15:00.000Z' },
        intent,
        orderId: 'order-1',
        orderTransaction,
        scheduleAfter: vi.fn(),
        supabase: {} as SupabaseClient,
      })
    ).resolves.toBeUndefined();
    expect(mocks.runPaidOrderSideEffects).toHaveBeenCalledOnce();
  });
});
