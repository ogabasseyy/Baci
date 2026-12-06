import { beforeEach, describe, expect, it, vi } from 'vitest';

const {
  afterMock,
  notifyOrderStatusChangeMock,
  maybeNotifyActivateProtectionMock,
  shouldDeferMock,
  loggerWarnMock,
} = vi.hoisted(() => ({
  afterMock: vi.fn((fn: () => Promise<void>) => {
    void fn();
  }),
  notifyOrderStatusChangeMock: vi.fn(),
  maybeNotifyActivateProtectionMock: vi.fn(),
  shouldDeferMock: vi.fn(),
  loggerWarnMock: vi.fn(),
}));

vi.mock('next/server', () => ({ after: afterMock }));
vi.mock('@/lib/expo-push', () => ({
  notifyOrderStatusChange: notifyOrderStatusChangeMock,
}));
vi.mock('@/lib/insurance/notify-activate-protection', () => ({
  maybeNotifyActivateProtection: maybeNotifyActivateProtectionMock,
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
}): MerchantAgentAuthContext {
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
    supabase: { from } as unknown as MerchantAgentAuthContext['supabase'],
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
  };
}

describe('scheduleMerchantAgentOrderNotifications', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    shouldDeferMock.mockResolvedValue(false);
    notifyOrderStatusChangeMock.mockResolvedValue(undefined);
    maybeNotifyActivateProtectionMock.mockResolvedValue(undefined);
  });

  it('skips scheduling when status did not change', () => {
    scheduleMerchantAgentOrderNotifications(makeCtx({}), {
      orderId: 'o-1',
      previousStatus: 'delivered',
      newStatus: 'delivered',
    });
    expect(afterMock).not.toHaveBeenCalled();
  });

  it('sends status push and protection activation reminder on delivered transitions', async () => {
    const ctx = makeCtx({
      orderRow: {
        customer_id: 'c-1',
        order_number: 'ORD-100',
        shipping_provider: 'SELF',
      },
      customerUserId: 'cu-1',
    });

    scheduleMerchantAgentOrderNotifications(ctx, {
      orderId: 'o-1',
      previousStatus: 'shipped',
      newStatus: 'delivered',
    });

    await vi.waitFor(() => {
      expect(notifyOrderStatusChangeMock).toHaveBeenCalledWith(
        'cu-1',
        'o-1',
        'ORD-100',
        'delivered'
      );
      expect(maybeNotifyActivateProtectionMock).toHaveBeenCalledWith('o-1');
    });
  });

  it('defers shipped push when GIGL pickup deferral applies and logs errors without throwing', async () => {
    shouldDeferMock.mockResolvedValue(true);
    const ctx = makeCtx({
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
    expect(notifyOrderStatusChangeMock).not.toHaveBeenCalled();
    expect(maybeNotifyActivateProtectionMock).not.toHaveBeenCalled();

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
