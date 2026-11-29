import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ChatwootOxygenCard } from './chatwoot-oxygen-card';

const dialogProps = vi.fn();
const cleanupMock = vi.hoisted(() => vi.fn().mockResolvedValue(undefined));
const cartRef = vi.hoisted(() => ({
  current: { isHydrated: true, clearCart: vi.fn() },
}));

vi.mock('@/hooks/merchant', () => ({
  useMerchantSafe: () => ({ merchant: { id: 'merchant-1' } }),
}));
vi.mock('@/hooks/cart', () => ({
  useCartSafe: () => cartRef.current,
}));
vi.mock('@/components/payments/oxygen/oxygen-checkout-cleanup', () => ({
  cleanupOxygenCompletedCheckout: cleanupMock,
}));
vi.mock('@/components/payments/oxygen/OxygenApplicationDialog', () => ({
  OxygenApplicationDialog: (props: Record<string, unknown>) => {
    dialogProps(props);
    return (
      <div data-testid="oxygen-dialog">
        <button
          type="button"
          onClick={() => (props.onCompleted as (() => void) | undefined)?.()}
        >
          Complete application
        </button>
      </div>
    );
  },
}));

describe('ChatwootOxygenCard completion & net_payable parity', () => {
  const fetchMock = vi.fn();

  beforeEach(() => {
    cartRef.current = { isHydrated: true, clearCart: vi.fn() };
    document.body.innerHTML = '';
    const holder = document.createElement('div');
    holder.id = 'cw-widget-holder';
    const widget = document.createElement('iframe');
    widget.id = 'chatwoot_live_chat_widget';
    holder.appendChild(widget);
    document.body.appendChild(holder);
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.resetAllMocks();
  });

  it('passes net_payable and selfieOrigins, runs cleanup, and shows Done — return to chat on completion', async () => {
    fetchMock.mockResolvedValueOnce(
      Response.json({
        order: {
          id: '60000000-0000-4000-8000-000000000001',
          order_number: 'ORD-707',
          payment_method: 'oxygen',
          customer_name: 'Ada Obi',
          customer_email: 'ada@example.com',
          total: 150_000,
          net_payable: 120_000,
        },
      })
    );
    const onCompleted = vi.fn();
    const onCloseCard = vi.fn();

    render(
      <ChatwootOxygenCard
        orderId="60000000-0000-4000-8000-000000000001"
        storeSlug="ogabassey"
        hostedOrigins={['https://payment.hydrogenpay.com']}
        selfieOrigins={['https://selfie.oxygen.example']}
        onCompleted={onCompleted}
        onCloseCard={onCloseCard}
      />
    );

    expect(await screen.findByTestId('oxygen-dialog')).toBeInTheDocument();
    expect(dialogProps).toHaveBeenCalledWith(
      expect.objectContaining({
        productAmount: 120_000,
        hostedOrigins: ['https://payment.hydrogenpay.com'],
        selfieOrigins: ['https://selfie.oxygen.example'],
      })
    );

    fireEvent.click(
      screen.getByRole('button', { name: 'Complete application' })
    );
    await waitFor(() =>
      expect(cleanupMock).toHaveBeenCalledWith(
        '60000000-0000-4000-8000-000000000001',
        'merchant-1',
        { merchantSlug: 'ogabassey', cart: cartRef.current }
      )
    );
    expect(onCompleted).toHaveBeenCalledWith({
      orderId: '60000000-0000-4000-8000-000000000001',
      orderNumber: 'ORD-707',
    });

    fireEvent.click(
      screen.getByRole('button', { name: 'Done — return to chat' })
    );
    expect(onCloseCard).toHaveBeenCalledTimes(1);
  });

  it('defers cleanup until the cart hydrates when completion happens before hydration', async () => {
    cartRef.current = { isHydrated: false, clearCart: vi.fn() };
    fetchMock.mockResolvedValueOnce(
      Response.json({
        order: {
          id: '60000000-0000-4000-8000-000000000001',
          payment_method: 'oxygen',
          customer_name: 'Ada Obi',
          customer_email: 'ada@example.com',
          net_payable: 90_000,
        },
      })
    );

    const view = render(
      <ChatwootOxygenCard
        orderId="60000000-0000-4000-8000-000000000001"
        storeSlug="ogabassey"
      />
    );

    expect(await screen.findByTestId('oxygen-dialog')).toBeInTheDocument();
    fireEvent.click(
      screen.getByRole('button', { name: 'Complete application' })
    );
    expect(cleanupMock).not.toHaveBeenCalled();

    cartRef.current = { isHydrated: true, clearCart: vi.fn() };
    view.rerender(
      <ChatwootOxygenCard
        orderId="60000000-0000-4000-8000-000000000001"
        storeSlug="ogabassey"
        hostedOrigins={[]}
      />
    );

    await waitFor(() => expect(cleanupMock).toHaveBeenCalledTimes(1));
  });

  it('shows a zero-due notice instead of OxygenApplicationDialog when net_payable is 0 or settled', async () => {
    fetchMock
      .mockResolvedValueOnce(
        Response.json({
          order: {
            id: '60000000-0000-4000-8000-000000000001',
            payment_method: 'oxygen',
            customer_name: 'Ada Obi',
            customer_email: 'ada@example.com',
            total: 50_000,
            net_payable: 0,
          },
        })
      )
      .mockResolvedValueOnce(
        Response.json({
          order: {
            id: '60000000-0000-4000-8000-000000000002',
            payment_method: 'oxygen',
            payment_status: 'paid',
            customer_name: 'Ada Obi',
            customer_email: 'ada@example.com',
            total: 100_000,
            net_payable: 100_000,
          },
        })
      );
    const onCloseCard = vi.fn();

    const view = render(
      <ChatwootOxygenCard
        orderId="60000000-0000-4000-8000-000000000001"
        storeSlug="ogabassey"
        onCloseCard={onCloseCard}
      />
    );

    expect(
      await screen.findByText(
        'This order is already covered — no financing is required.'
      )
    ).toBeInTheDocument();
    expect(screen.queryByTestId('oxygen-dialog')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Return to chat' }));
    expect(onCloseCard).toHaveBeenCalledTimes(1);

    view.rerender(
      <ChatwootOxygenCard
        orderId="60000000-0000-4000-8000-000000000002"
        storeSlug="ogabassey"
      />
    );
    expect(
      await screen.findByText(
        'This order is already covered — no financing is required.'
      )
    ).toBeInTheDocument();
    expect(screen.queryByTestId('oxygen-dialog')).not.toBeInTheDocument();
  });

  it('fails closed when net_payable is missing instead of falling back to gross order.total', async () => {
    fetchMock.mockResolvedValueOnce(
      Response.json({
        order: {
          id: '60000000-0000-4000-8000-000000000001',
          payment_method: 'oxygen',
          customer_name: 'Ada Obi',
          customer_email: 'ada@example.com',
          total: 150_000,
        },
      })
    );

    render(
      <ChatwootOxygenCard
        orderId="60000000-0000-4000-8000-000000000001"
        storeSlug="ogabassey"
      />
    );

    expect(
      await screen.findByText('I couldn’t load the details from your checkout.')
    ).toBeInTheDocument();
    expect(screen.queryByTestId('oxygen-dialog')).not.toBeInTheDocument();
  });
});
