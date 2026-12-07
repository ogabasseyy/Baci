import { beforeEach, describe, expect, it, vi } from 'vitest';

const {
  afterMock,
  notifyCustomerWithStoreMock,
  shouldDeferMock,
  loggerWarnMock,
} = vi.hoisted(() => ({
  afterMock: vi.fn((fn: () => Promise<void>) => {
    void fn();
  }),
  notifyCustomerWithStoreMock: vi.fn(),
  shouldDeferMock: vi.fn(),
  loggerWarnMock: vi.fn(),
}));

vi.mock('next/server', () => ({ after: afterMock }));
vi.mock('@/lib/expo-push-core', () => ({
  notifyCustomerWithStore: notifyCustomerWithStoreMock,
}));
vi.mock('@/lib/shipping/gigl-shipment-pickup-state', () => ({
  shouldDeferShippedNotificationToGigPickup: shouldDeferMock,
}));
vi.mock('@/lib/logger', () => ({
  logger: { warn: loggerWarnMock },
}));

import type { MerchantAgentAuthContext } from './auth-context';
import { scheduleMerchantAgentOrderNotifications } from './order-status-notifications';

function makeCtx(options: {
  orderRow?: {
    customer_id: string | null;
    order_number: string;
    shipping_provider: string | null;
  } | null;
  customerUserId?: string | null;
  claimedPolicyIds?: string[];
}) {
  const rpc = vi.fn(async (fn: string) => {
    if (fn === 'merchant_agent_claim_activation_reminder_policies') {
      return { data: options.claimedPolicyIds ?? [], error: null };
    }
    if (fn === 'merchant_agent_fetch_order_customer_push_tokens') {
      return {
        data: [{ token: 'ExponentPushToken[abc]', platform: 'ios' }],
        error: null,
      };
    }
    return { data: null, error: null };
  });

  const from = vi.fn((table: string) => ({
    select: () => ({
      eq: () => ({
        eq: () => ({
          maybeSingle: async () => ({
            data: table === 'orders' ? (options.orderRow ?? null) : null,
            error: null,
          }),
        }),
        maybeSingle: async () => ({
          data:
            table === 'customers' && options.customerUserId
              ? { user_id: options.customerUserId }
              : null,
          error: null,
        }),
      }),
    }),
  }));

  return {
    rpc,
    ctx: {
      supabase: {
        from,
        rpc,
      } as unknown as MerchantAgentAuthContext['supabase'],
      userId: 'u-1',
      merchantId: 'm-1',
      merchantSlug: 'pilot',
      businessName: 'Pilot',
      access: {
        merchantId: 'm-1',
        role: 'owner',
        isOwner: true,
        isStaff: false,
        permissions: { full_access: { all: true } },
      },
      merchantMeta: {
        currency: 'NGN',
        supportEmail: null,
        emailSenderName: null,
        taxIdentificationNumber: null,
        cacRcNumber: null,
      },
    } satisfies MerchantAgentAuthContext,
  };
}

describe('scheduleMerchantAgentOrderNotifications', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    shouldDeferMock.mockResolvedValue(false);
    notifyCustomerWithStoreMock.mockResolvedValue({
      sent: 1,
      failed: 0,
      errors: [],
    });
  });

  it('skips scheduling when status did not change', () => {
    const { ctx } = makeCtx({});
    scheduleMerchantAgentOrderNotifications(ctx, {
      orderId: 'o-1',
      previousStatus: 'delivered',
      newStatus: 'delivered',
    });
    expect(afterMock).not.toHaveBeenCalled();
  });

  it('sends status push and merchant-scoped protection activation reminder on delivered transitions', async () => {
    const { ctx, rpc } = makeCtx({
      orderRow: {
        customer_id: 'c-1',
        order_number: 'ORD-100',
        shipping_provider: 'SELF',
      },
      customerUserId: 'cu-1',
      claimedPolicyIds: ['pol-1'],
    });

    scheduleMerchantAgentOrderNotifications(ctx, {
      orderId: 'o-1',
      previousStatus: 'shipped',
      newStatus: 'delivered',
    });

    await vi.waitFor(() => {
      expect(notifyCustomerWithStoreMock).toHaveBeenCalledTimes(2);
    });

    expect(notifyCustomerWithStoreMock).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        fetchCustomerTokens: expect.any(Function),
      }),
      'cu-1',
      '🎉 Order Delivered!',
      'Your order #ORD-100 has been delivered. Enjoy!',
      {
        type: 'order_update',
        orderId: 'o-1',
        orderNumber: 'ORD-100',
        status: 'delivered',
      },
      'orders',
      { merchantId: 'm-1' }
    );

    expect(rpc).toHaveBeenCalledWith(
      'merchant_agent_claim_activation_reminder_policies',
      { p_merchant_id: 'm-1', p_order_id: 'o-1' }
    );
    expect(notifyCustomerWithStoreMock).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        fetchCustomerTokens: expect.any(Function),
      }),
      'cu-1',
      expect.any(String),
      expect.any(String),
      expect.objectContaining({ orderId: 'o-1' }),
      'orders',
      { merchantId: 'm-1' }
    );
  });

  it('releases claimed policies when protection activation push sends zero tokens', async () => {
    notifyCustomerWithStoreMock
      .mockResolvedValueOnce({ sent: 1, failed: 0, errors: [] })
      .mockResolvedValueOnce({ sent: 0, failed: 0, errors: [] });

    const { ctx, rpc } = makeCtx({
      orderRow: {
        customer_id: 'c-1',
        order_number: 'ORD-100',
        shipping_provider: 'SELF',
      },
      customerUserId: 'cu-1',
      claimedPolicyIds: ['pol-1'],
    });

    scheduleMerchantAgentOrderNotifications(ctx, {
      orderId: 'o-1',
      previousStatus: 'shipped',
      newStatus: 'delivered',
    });

    await vi.waitFor(() => {
      expect(rpc).toHaveBeenCalledWith(
        'merchant_agent_release_activation_reminder_policies',
        { p_merchant_id: 'm-1', p_order_id: 'o-1', p_policy_ids: ['pol-1'] }
      );
    });
  });

  it('defers shipped push when GIGL pickup deferral applies and logs errors without throwing', async () => {
    shouldDeferMock.mockResolvedValue(true);
    const { ctx } = makeCtx({
      orderRow: {
        customer_id: 'c-1',
        order_number: 'ORD-101',
        shipping_provider: 'GIGL',
      },
      customerUserId: 'cu-1',
    });

    scheduleMerchantAgentOrderNotifications(ctx, {
      orderId: 'o-2',
      previousStatus: 'processing',
      newStatus: 'shipped',
    });

    await vi.waitFor(() => {
      expect(shouldDeferMock).toHaveBeenCalled();
    });
    expect(notifyCustomerWithStoreMock).not.toHaveBeenCalled();

    shouldDeferMock.mockRejectedValueOnce(new Error('network blip'));
    scheduleMerchantAgentOrderNotifications(ctx, {
      orderId: 'o-3',
      previousStatus: 'processing',
      newStatus: 'shipped',
    });

    await vi.waitFor(() => {
      expect(loggerWarnMock).toHaveBeenCalled();
    });
  });
});
