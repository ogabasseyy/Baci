import {
  type ManualOrderDraft,
  MERCHANT_AGENT_CONTRACT_VERSION,
} from '@baci/shared/contracts';
import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { LIGHT_COLORS } from '@/constants/theme';

const { apiClientMock, invalidateQueriesMock } = vi.hoisted(() => ({
  apiClientMock: vi.fn(),
  invalidateQueriesMock: vi.fn(),
}));

vi.mock('@tanstack/react-query', () => ({
  useQueryClient: () => ({ invalidateQueries: invalidateQueriesMock }),
}));

vi.mock('@/hooks/useTheme', () => ({
  useTheme: () => ({ colors: LIGHT_COLORS, isDark: false }),
}));

vi.mock('@/lib/api-client', () => ({
  apiClient: apiClientMock,
}));

vi.mock('expo-crypto', () => ({
  randomUUID: () => '55555555-5555-4555-8555-555555555555',
}));

vi.mock('expo-router', () => ({
  router: { push: vi.fn() },
}));

import { clearPersistedAgentDrafts } from '@/lib/agent-draft-storage';
import { EditableDraftOrderCard } from './EditableDraftOrderCard';

const DRAFT: ManualOrderDraft = {
  contractVersion: MERCHANT_AGENT_CONTRACT_VERSION,
  customerName: 'Ada Obi',
  customerPhone: '+2348011111111',
  currency: 'NGN',
  paymentStatus: 'unpaid',
  discountAmount: 0,
  shippingFee: 1500,
  taxAmount: 0,
  items: [{ name: 'Charger', quantity: 2, price: 25000 }],
};

describe('EditableDraftOrderCard', () => {
  beforeEach(() => {
    apiClientMock.mockReset();
    invalidateQueriesMock.mockClear();
    clearPersistedAgentDrafts();
  });

  it('submits manual order and reuses idempotencyKey cleanly on retry', async () => {
    const user = userEvent.setup();
    apiClientMock
      .mockRejectedValueOnce(new Error('Timeout after commit'))
      .mockResolvedValueOnce({
        outcome: 'replay',
        orderId: '10000001-1111-4111-8111-111111111111',
        orderNumber: 'ORD-501',
        total: 51500,
        amountPaid: 0,
        paymentStatus: 'unpaid',
        shippingStatus: 'pending',
      });

    render(
      <EditableDraftOrderCard
        draft={DRAFT}
        merchantId="aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"
        onDismissSheet={vi.fn()}
      />
    );

    await user.click(screen.getByRole('button', { name: 'Create Order' }));

    await screen.findByText('Timeout after commit');
    const retryBtn = await screen.findByRole('button', {
      name: 'Retry Create Order',
    });
    await user.click(retryBtn);

    await screen.findByText(
      (_text, element) =>
        element?.textContent === 'Order #ORD-501 created (recovered).'
    );
    expect(apiClientMock).toHaveBeenCalledTimes(2);

    const firstBody = JSON.parse(
      apiClientMock.mock.calls[0]?.[1]?.body as string
    );
    const secondBody = JSON.parse(
      apiClientMock.mock.calls[1]?.[1]?.body as string
    );
    expect(firstBody.idempotencyKey).toBe(
      '55555555-5555-4555-8555-555555555555'
    );
    expect(secondBody.idempotencyKey).toBe(firstBody.idempotencyKey);
    expect(invalidateQueriesMock).toHaveBeenCalled();
  });

  it('requires an explicit partial payment amount when partially_paid is selected instead of fabricating half total', async () => {
    apiClientMock.mockResolvedValueOnce({
      outcome: 'created',
      orderId: '10000002-1111-4111-8111-111111111111',
      orderNumber: 'ORD-502',
      total: 51500,
      amountPaid: 10000,
      paymentStatus: 'partially_paid',
      shippingStatus: 'pending',
    });

    render(
      <EditableDraftOrderCard
        draft={DRAFT}
        merchantId="aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"
        onDismissSheet={vi.fn()}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: 'partially paid' }));
    fireEvent.click(screen.getByRole('button', { name: 'Create Order' }));

    expect(apiClientMock).not.toHaveBeenCalled();
    expect(
      screen.getByText(
        /Enter a partial payment amount greater than 0 and less than the order total/
      )
    ).toBeTruthy();

    const partialInput = screen.getByPlaceholderText(
      'Partial payment amount (NGN)'
    );
    fireEvent.change(partialInput, { target: { value: '10000' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create Order' }));

    await screen.findByText(
      (_text, element) =>
        element?.textContent === 'Order #ORD-502 created (saved).'
    );

    const submitted = JSON.parse(
      apiClientMock.mock.calls[0]?.[1]?.body as string
    );
    expect(submitted.paymentStatus).toBe('partially_paid');
    expect(submitted.partialAmount).toBe(10000);
  });

  it('preserves submitted draft state across unmount and remount so historical drafts cannot create duplicate orders', async () => {
    apiClientMock.mockResolvedValueOnce({
      outcome: 'created',
      orderId: '10000003-1111-4111-8111-111111111111',
      orderNumber: 'ORD-503',
      total: 51500,
      amountPaid: 0,
      paymentStatus: 'unpaid',
      shippingStatus: 'pending',
    });

    const firstRender = render(
      <EditableDraftOrderCard
        draft={DRAFT}
        draftKey="tool-call-order-1"
        merchantId="aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"
        onDismissSheet={vi.fn()}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: 'Create Order' }));

    await screen.findByText(
      (_text, element) =>
        element?.textContent === 'Order #ORD-503 created (saved).'
    );

    firstRender.unmount();

    render(
      <EditableDraftOrderCard
        draft={DRAFT}
        draftKey="tool-call-order-1"
        merchantId="aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"
        onDismissSheet={vi.fn()}
      />
    );

    expect(
      screen.getByText(
        (_text, element) =>
          element?.textContent === 'Order #ORD-503 created (saved).'
      )
    ).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Create Order' })).toBeNull();
    expect(apiClientMock).toHaveBeenCalledTimes(1);
  });
});
