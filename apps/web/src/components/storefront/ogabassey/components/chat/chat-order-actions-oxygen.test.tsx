import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { resetChatCancellationStateForTests } from './chat-cancellation-state';
import { ChatOrderActions } from './chat-order-actions';

const mocks = vi.hoisted(() => ({
  merchant: {
    slug: 'ogabassey',
    feature_settings: { oxygen_enabled: true } as
      | { oxygen_enabled?: boolean }
      | undefined,
  },
  fetchWithCsrf: vi.fn(),
}));

vi.mock('@/hooks/merchant', () => ({
  useMerchantSafe: () => ({ basePath: '/ogabassey', merchant: mocks.merchant }),
}));
vi.mock('@/lib/api-client', () => ({ fetchWithCsrf: mocks.fetchWithCsrf }));
vi.mock('@/lib/supabase/client', () => ({
  createClient: () => ({
    auth: {
      onAuthStateChange: () => ({
        data: { subscription: { unsubscribe: () => undefined } },
      }),
    },
  }),
}));

describe('ChatOrderActions Oxygen continuation', () => {
  beforeEach(() => {
    resetChatCancellationStateForTests();
    mocks.merchant = {
      slug: 'ogabassey',
      feature_settings: { oxygen_enabled: true },
    };
    global.fetch = vi.fn();
  });

  it('shows Continue Pay Small Small for unpaid, pending, and partially_paid Oxygen orders only', async () => {
    const onContinueApplication = vi.fn();
    vi.mocked(global.fetch).mockResolvedValueOnce(
      Response.json({
        orders: [
          {
            id: '11111111-1111-4111-8111-111111111111',
            order_number: 'ORD-PARTIAL',
            payment_method: 'oxygen',
            payment_status: 'partially_paid',
            shipping_status: 'pending',
          },
          {
            id: '22222222-2222-4222-8222-222222222222',
            order_number: 'ORD-PENDING',
            payment_method: 'oxygen',
            payment_status: 'pending',
            shipping_status: 'pending',
          },
          {
            id: '33333333-3333-4333-8333-333333333333',
            order_number: 'ORD-PAID',
            payment_method: 'oxygen',
            payment_status: 'paid',
            shipping_status: 'pending',
          },
        ],
      })
    );

    render(
      <ChatOrderActions
        merchantSlug="ogabassey"
        onContinueApplication={onContinueApplication}
      />
    );
    await userEvent
      .setup()
      .click(screen.getByRole('button', { name: /view my orders/i }));

    const buttons = await screen.findAllByRole('button', {
      name: 'Continue Pay Small Small',
    });
    expect(buttons).toHaveLength(2);
    await userEvent.setup().click(buttons[0]);
    expect(onContinueApplication).toHaveBeenCalledWith(
      '11111111-1111-4111-8111-111111111111'
    );
  });
});
