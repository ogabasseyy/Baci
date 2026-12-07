import {
  MERCHANT_AGENT_CONTRACT_VERSION,
  type OrderDetailOutput,
} from '@baci/shared/contracts';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { LIGHT_COLORS } from '@/constants/theme';

const { pushMock } = vi.hoisted(() => ({ pushMock: vi.fn() }));

vi.mock('@/hooks/useTheme', () => ({
  useTheme: () => ({ colors: LIGHT_COLORS, isDark: false }),
}));

vi.mock('expo-router', () => ({
  router: { push: pushMock },
}));

import { OrderSummaryCard } from './OrderSummaryCard';

const ORDER_DETAIL: OrderDetailOutput = {
  contractVersion: MERCHANT_AGENT_CONTRACT_VERSION,
  id: '11111111-1111-4111-8111-111111111111',
  orderNumber: 'ORD-901',
  customerName: 'Ada Obi',
  customerEmail: 'ada@example.com',
  customerPhone: '+2348011111111',
  currency: 'NGN',
  subtotal: 50000,
  discountAmount: 0,
  shippingFee: 1500,
  taxAmount: 0,
  total: 51500,
  amountPaid: 0,
  paymentStatus: 'unpaid',
  shippingStatus: 'pending',
  isCancelled: false,
  isCreditOrder: false,
  shippingProvider: null,
  trackingNumber: null,
  notes: null,
  createdAt: '2026-12-06T10:00:00.000Z',
  updatedAt: '2026-12-06T10:00:00.000Z',
  items: [
    {
      id: 'item-1',
      productId: null,
      name: 'iPhone Case',
      variantName: null,
      quantity: 2,
      price: 25000,
    },
  ],
  canUpdateStatus: true,
  canSelfFulfill: true,
  canSendReminder: true,
};

describe('OrderSummaryCard', () => {
  it('renders order details, triggers quick prompts for eligible actions, and navigates to order detail', () => {
    pushMock.mockClear();
    const onQuickPrompt = vi.fn();
    const onDismissSheet = vi.fn();

    render(
      <OrderSummaryCard
        data={ORDER_DETAIL}
        onDismissSheet={onDismissSheet}
        onQuickPrompt={onQuickPrompt}
      />
    );

    expect(screen.getByText(/ORD-901/)).toBeTruthy();
    expect(screen.getByText(/Ada Obi/)).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /Send Reminder/i }));
    expect(onQuickPrompt).toHaveBeenCalledWith(
      expect.stringContaining('ORD-901')
    );

    fireEvent.click(screen.getByRole('button', { name: /Self-Fulfill/i }));
    expect(onQuickPrompt).toHaveBeenCalledWith(
      expect.stringContaining('self-fulfill')
    );

    fireEvent.click(screen.getByRole('button', { name: /Open Order/i }));
    expect(onDismissSheet).toHaveBeenCalledTimes(1);
    expect(pushMock).toHaveBeenCalledWith(
      '/(admin)/order/11111111-1111-4111-8111-111111111111'
    );
  });
});
