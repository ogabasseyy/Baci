import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { MerchantAgentAuthContext } from './auth-context';

const { getDetailsMock, loadSnapshotMock, createApprovalMock } = vi.hoisted(
  () => ({
    getDetailsMock: vi.fn(),
    loadSnapshotMock: vi.fn(),
    createApprovalMock: vi.fn(),
  })
);

vi.mock('./order-read-helpers', () => ({
  getMerchantOrderDetails: getDetailsMock,
  loadMerchantOrderSnapshot: loadSnapshotMock,
}));

vi.mock('./approval-create', () => ({
  createMerchantAgentApproval: createApprovalMock,
}));

import {
  proposeOrderStatusUpdate,
  proposePaymentReminder,
  proposeSelfFulfillOrder,
} from './order-write-helpers';

function makeCtx(
  permissions: Record<string, Record<string, boolean>> = {
    full_access: { all: true },
  }
): MerchantAgentAuthContext {
  const isOwner = Boolean(permissions.full_access?.all);
  return {
    supabase: {} as MerchantAgentAuthContext['supabase'],
    userId: 'u-1',
    merchantId: 'm-1',
    merchantSlug: 'pilot',
    businessName: 'Pilot',
    access: {
      merchantId: 'm-1',
      role: isOwner ? 'owner' : 'staff',
      isOwner,
      isStaff: !isOwner,
      permissions,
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

describe('order-write-helpers', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    createApprovalMock.mockResolvedValue({ approvalId: 'ap-1' });
  });

  it('enforces edit/fulfill permissions and blocks invalid status transitions', async () => {
    await expect(
      proposeOrderStatusUpdate(makeCtx({}), {
        orderId: 'o-1',
        targetStatus: 'processing',
      })
    ).rejects.toThrow('FORBIDDEN_ORDERS_EDIT');

    await expect(
      proposeSelfFulfillOrder(makeCtx({}), { orderId: 'o-1' })
    ).rejects.toThrow('FORBIDDEN_ORDERS_FULFILL');

    getDetailsMock.mockResolvedValueOnce({
      id: 'o-1',
      orderNumber: 'ORD-1',
      customerName: 'Ada',
      paymentStatus: 'unpaid',
      shippingStatus: 'pending',
      isCancelled: false,
      isCreditOrder: false,
      updatedAt: '2026-05-01T00:00:00Z',
    });
    await expect(
      proposeOrderStatusUpdate(makeCtx(), {
        orderId: 'o-1',
        targetStatus: 'processing',
      })
    ).rejects.toThrow('PAYMENT_REQUIRED');
  });

  it('creates an approval snapshot for payment reminders on unpaid orders and rejects paid orders', async () => {
    loadSnapshotMock.mockResolvedValueOnce({
      rawShippingStatus: 'pending',
      detail: {
        id: 'o-2',
        orderNumber: 'ORD-2',
        customerName: 'Ada',
        customerEmail: 'ada@example.com',
        customerPhone: null,
        paymentStatus: 'paid',
        isCancelled: false,
        total: 10000,
        amountPaid: 10000,
        currency: 'NGN',
        updatedAt: '2026-05-01T00:00:00Z',
      },
    });
    await expect(proposePaymentReminder(makeCtx(), 'o-2')).rejects.toThrow(
      'ORDER_ALREADY_PAID'
    );

    loadSnapshotMock.mockResolvedValueOnce({
      rawShippingStatus: 'pending',
      detail: {
        id: 'o-3',
        orderNumber: 'ORD-3',
        customerName: 'Ada',
        customerEmail: 'ada@example.com',
        customerPhone: null,
        paymentStatus: 'unpaid',
        isCancelled: false,
        total: 10000,
        amountPaid: 2000,
        currency: 'NGN',
        updatedAt: '2026-05-01T00:00:00Z',
      },
    });
    const res = await proposePaymentReminder(makeCtx(), 'o-3');
    expect(res).toEqual({ approvalId: 'ap-1' });
    expect(createApprovalMock).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        toolName: 'sendPaymentReminder',
        targetId: 'o-3',
      })
    );
  });
});
