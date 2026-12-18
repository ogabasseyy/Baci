import {
  MERCHANT_AGENT_CONTRACT_VERSION,
  type OrderListOutput,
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

import { OrderListCard } from './OrderListCard';

const ORDER_LIST: OrderListOutput = {
  contractVersion: MERCHANT_AGENT_CONTRACT_VERSION,
  scope: 'merchant_wide',
  branchName: null,
  totalMatched: 1,
  items: [
    {
      id: '22222222-2222-4222-8222-222222222222',
      orderNumber: 'ORD-902',
      customerName: 'Chidi Okeke',
      customerPhone: null,
      total: 120000,
      amountPaid: 120000,
      currency: 'NGN',
      paymentStatus: 'paid',
      shippingStatus: 'processing',
      itemCount: 1,
      createdAt: '2026-12-06T10:00:00.000Z',
    },
  ],
};

describe('OrderListCard', () => {
  it('renders order rows, triggers inspect prompt, and navigates on Open', () => {
    pushMock.mockClear();
    const onDismissSheet = vi.fn();
    const onQuickPrompt = vi.fn();

    render(
      <OrderListCard
        data={ORDER_LIST}
        onDismissSheet={onDismissSheet}
        onQuickPrompt={onQuickPrompt}
      />
    );

    expect(screen.getByText(/ORD-902/)).toBeTruthy();
    expect(screen.getByText(/Chidi Okeke/)).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Inspect' }));
    expect(onQuickPrompt).toHaveBeenCalledWith(
      expect.stringContaining('ORD-902')
    );

    fireEvent.click(screen.getByRole('button', { name: 'Open' }));
    expect(onDismissSheet).toHaveBeenCalledTimes(1);
    expect(pushMock).toHaveBeenCalledWith(
      '/(admin)/order/22222222-2222-4222-8222-222222222222'
    );
  });
});
