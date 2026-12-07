import { beforeEach, describe, expect, it, vi } from 'vitest';

const mockAfterCallbacks: Array<() => Promise<unknown> | unknown> = [];

vi.mock('next/server', () => ({
  after: vi.fn((cb: () => Promise<unknown> | unknown) => {
    mockAfterCallbacks.push(cb);
  }),
}));

vi.mock('@/lib/immediate-order/deliver-claimed-notification', () => ({
  deliverClaimedImmediateOrderNotification: vi.fn(async () => undefined),
}));

vi.mock('@/lib/immediate-order/notification-claim', () => ({
  claimImmediateOrderNotificationWithProof: vi.fn(),
}));

vi.mock('@/lib/immediate-order-notification', async () => {
  const actual = await vi.importActual<
    typeof import('@/lib/immediate-order-notification')
  >('@/lib/immediate-order-notification');
  return {
    ...actual,
    provisionPreResponsePayformeDva: vi.fn(),
    queueMerchantOrderNotifications: vi.fn(),
  };
});

import { deliverClaimedImmediateOrderNotification } from '@/lib/immediate-order/deliver-claimed-notification';
import { claimImmediateOrderNotificationWithProof } from '@/lib/immediate-order/notification-claim';
import {
  provisionPreResponsePayformeDva,
  queueMerchantOrderNotifications,
} from '@/lib/immediate-order-notification';
import { provisionReusedPayformeOrder } from './provision-reused-payforme-order';

function createSupabaseMock(trackedOrder: Record<string, unknown>) {
  const maybeSingle = vi.fn(async () => ({
    data: {
      id: 'merchant-1',
      business_name: 'Ogabassey',
      slug: 'ogabassey',
      phone: '+2348000000000',
      support_email: 'support@ogabassey.com',
      email_sender_name: 'Ogabassey',
      tax_identification_number: null,
      cac_rc_number: null,
      payout_currency: 'NGN',
    },
    error: null,
  }));
  const eq = vi.fn(() => ({ maybeSingle }));
  const select = vi.fn(() => ({ eq }));
  const from = vi.fn(() => ({ select }));
  const rpc = vi.fn(async () => ({
    data: [trackedOrder],
    error: null,
  }));
  return { from, rpc };
}

describe('provisionReusedPayformeOrder', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockAfterCallbacks.length = 0;
  });

  it('provisions a Pay for Me DVA pre-response and queues payment-request & merchant notifications when none exists', async () => {
    const supabase = createSupabaseMock({
      id: 'order-1',
      order_number: 'ORD-401',
      created_at: '2026-12-01T10:00:00.000Z',
      currency: 'NGN',
      subtotal: 150000,
      shipping_cost: 0,
      total: 150000,
      amount_paid: 0,
      wallet_ledger_used: 0,
      savings_ledger_used: 0,
      payment_status: 'unpaid',
      customer_name: 'Ada Lovelace',
      customer_email: 'ada@example.test',
      customer_phone: '08012345678',
      shipping_address: {
        address: '12 Adeola Odeku',
        city: 'Lagos',
        state: 'LA',
      },
      items: [{ name: 'iPhone 16', quantity: 1, price: 150000 }],
      payment_accounts: [],
    });
    const virtualAccount = {
      account_name: 'Ogabassey / Ada Lovelace',
      account_number: '9988776655',
      bank_name: 'Wema Bank',
    };
    vi.mocked(provisionPreResponsePayformeDva).mockResolvedValueOnce({
      virtualAccount,
      attempted: true,
    });
    vi.mocked(claimImmediateOrderNotificationWithProof).mockResolvedValueOnce({
      shouldDeliver: true,
      claimToken: 'claim-token-1',
      claimStatus: 'processing',
    });

    const reusedOrder: Record<string, unknown> & {
      id: string;
      tracking_token?: string | null;
    } = {
      id: 'order-1',
      tracking_token: 'trk-401',
    };

    await provisionReusedPayformeOrder({
      supabase: supabase as never,
      order: reusedOrder,
      merchantId: 'merchant-1',
      customerEmail: 'ada@example.test',
      trackingToken: 'trk-401',
    });

    expect(provisionPreResponsePayformeDva).toHaveBeenCalledTimes(1);
    expect(reusedOrder.virtual_account).toEqual(virtualAccount);
    expect(claimImmediateOrderNotificationWithProof).toHaveBeenCalledWith(
      supabase,
      'order-1',
      'trk-401'
    );
    expect(queueMerchantOrderNotifications).toHaveBeenCalledWith(
      expect.objectContaining({
        merchantId: 'merchant-1',
        orderId: 'order-1',
        orderNumber: 'ORD-401',
        paymentMethod: 'payforme',
      })
    );
    expect(mockAfterCallbacks).toHaveLength(1);
    await mockAfterCallbacks[0]();
    expect(deliverClaimedImmediateOrderNotification).toHaveBeenCalledWith(
      expect.objectContaining({
        orderId: 'order-1',
        effectivePaymentMethod: 'payforme',
        claimToken: 'claim-token-1',
        preResponsePayforme: { virtualAccount, attempted: true },
      })
    );
  });

  it('reuses an existing active DVA without double-provisioning while still delivering the payment-request email', async () => {
    const supabase = createSupabaseMock({
      id: 'order-1',
      order_number: 'ORD-401',
      currency: 'NGN',
      subtotal: 150000,
      total: 150000,
      payment_status: 'unpaid',
      customer_name: 'Ada Lovelace',
      customer_email: 'ada@example.test',
      items: [{ name: 'iPhone 16', quantity: 1, price: 150000 }],
      payment_accounts: [
        {
          account_number: '1234567890',
          account_name: 'Existing DVA',
          bank_name: 'Wema Bank',
          provider: 'paystack',
          expires_at: new Date(Date.now() + 86_400_000).toISOString(),
        },
      ],
    });
    vi.mocked(claimImmediateOrderNotificationWithProof).mockResolvedValueOnce({
      shouldDeliver: true,
      claimToken: 'claim-token-2',
      claimStatus: 'processing',
    });

    const reusedOrder: Record<string, unknown> & {
      id: string;
      tracking_token?: string | null;
    } = {
      id: 'order-1',
      tracking_token: 'trk-401',
    };

    await provisionReusedPayformeOrder({
      supabase: supabase as never,
      order: reusedOrder,
      merchantId: 'merchant-1',
      customerEmail: 'ada@example.test',
      trackingToken: 'trk-401',
    });

    expect(provisionPreResponsePayformeDva).not.toHaveBeenCalled();
    expect(reusedOrder.virtual_account).toEqual({
      account_name: 'Existing DVA',
      account_number: '1234567890',
      bank_name: 'Wema Bank',
    });
    expect(mockAfterCallbacks).toHaveLength(1);
    await mockAfterCallbacks[0]();
    expect(deliverClaimedImmediateOrderNotification).toHaveBeenCalledWith(
      expect.objectContaining({
        preResponsePayforme: {
          virtualAccount: {
            account_name: 'Existing DVA',
            account_number: '1234567890',
            bank_name: 'Wema Bank',
          },
          attempted: true,
        },
      })
    );
  });
});
