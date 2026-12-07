import {
  type FailedCheckoutListOutput,
  MERCHANT_AGENT_CONTRACT_VERSION,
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

import { FailedCheckoutListCard } from './FailedCheckoutListCard';

const FAILED_LIST: FailedCheckoutListOutput = {
  contractVersion: MERCHANT_AGENT_CONTRACT_VERSION,
  scope: 'merchant_wide',
  branchName: null,
  currency: 'NGN',
  items: [
    {
      orderId: '33333333-3333-4333-8333-333333333333',
      orderNumber: 'ORD-903',
      customerName: 'Bola Ade',
      customerEmail: null,
      customerPhone: '+2348011111111',
      total: 85000,
      amountPaid: 0,
      currency: 'NGN',
      paymentStatus: 'failed',
      shippingStatus: 'pending',
      failureReason: 'Insufficient funds',
      gateway: 'paystack',
      createdAt: '2026-12-06T10:00:00.000Z',
    },
  ],
};

describe('FailedCheckoutListCard', () => {
  it('renders failed checkout summary and triggers payment-reminder prompt', () => {
    const onQuickPrompt = vi.fn();

    render(
      <FailedCheckoutListCard
        data={FAILED_LIST}
        onDismissSheet={vi.fn()}
        onQuickPrompt={onQuickPrompt}
      />
    );

    expect(screen.getByText(/ORD-903/)).toBeTruthy();
    expect(screen.getByText(/Bola Ade/)).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /Remind/i }));
    expect(onQuickPrompt).toHaveBeenCalledWith(
      expect.stringContaining('ORD-903')
    );
  });
});
