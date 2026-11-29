import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ChatwootOxygenCard } from './chatwoot-oxygen-card';

const dialogProps = vi.fn();
const cleanupMock = vi.hoisted(() => vi.fn().mockResolvedValue(undefined));
const cartState = vi.hoisted(() => ({ clearCart: vi.fn() }));

vi.mock('@/hooks/merchant', () => ({
  useMerchantSafe: () => ({ merchant: { id: 'merchant-1' } }),
}));

vi.mock('@/hooks/cart', () => ({
  useCartSafe: () => cartState,
}));

vi.mock('@/components/payments/oxygen/oxygen-checkout-cleanup', () => ({
  cleanupOxygenCompletedCheckout: cleanupMock,
}));

vi.mock('@/components/payments/oxygen/OxygenApplicationDialog', () => ({
  OxygenApplicationDialog: (props: Record<string, unknown>) => {
    dialogProps(props);
    return (
      <div data-testid="oxygen-dialog">
        Embedded Oxygen Dialog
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

describe('ChatwootOxygenCard', () => {
  const fetchMock = vi.fn();
  let holder: HTMLDivElement;
  let widget: HTMLIFrameElement;

  beforeEach(() => {
    document.body.innerHTML = '';
    holder = document.createElement('div');
    holder.id = 'cw-widget-holder';
    widget = document.createElement('iframe');
    widget.id = 'chatwoot_live_chat_widget';
    widget.inert = false;
    holder.appendChild(widget);
    document.body.appendChild(holder);
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.resetAllMocks();
  });

  it('loads order contact, marks widget inert, forwards hostedOrigins, and restores widget state on hide/resume', async () => {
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

    render(
      <ChatwootOxygenCard
        orderId="60000000-0000-4000-8000-000000000001"
        storeSlug="savings-synthetic"
        hostedOrigins={['https://payment.hydrogenpay.com']}
      />
    );

    expect(await screen.findByTestId('oxygen-dialog')).toBeInTheDocument();
    expect(widget.inert).toBe(true);
    expect(dialogProps).toHaveBeenCalledWith(
      expect.objectContaining({
        embedded: true,
        orderId: '60000000-0000-4000-8000-000000000001',
        merchantSlug: 'savings-synthetic',
        hostedOrigins: ['https://payment.hydrogenpay.com'],
        prefill: {
          first_name: 'Ada',
          last_name: 'Obi',
          email: 'ada@example.com',
        },
      })
    );

    fireEvent.click(screen.getByRole('button', { name: 'Back to conversation' }));
    expect(widget.inert).toBe(false);
    expect(screen.queryByTestId('oxygen-dialog')).not.toBeInTheDocument();

    fireEvent.click(
      screen.getByRole('button', { name: /continue secure application/i })
    );
    await waitFor(() => expect(widget.inert).toBe(true));
    expect(await screen.findByTestId('oxygen-dialog')).toBeInTheDocument();
  });

  it('shows a retryable error on mismatched or failed order lookup and recovers on retry', async () => {
    fetchMock
      .mockResolvedValueOnce(
        Response.json({
          order: {
            id: 'other-order-id',
            payment_method: 'paystack',
            customer_name: 'Ada Obi',
            customer_email: 'ada@example.com',
          },
        })
      )
      .mockResolvedValueOnce(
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

    render(
      <ChatwootOxygenCard
        orderId="60000000-0000-4000-8000-000000000001"
        storeSlug="savings-synthetic"
      />
    );

    expect(
      await screen.findByText('I couldn’t load the details from your checkout.')
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByTestId('oxygen-dialog')).toBeInTheDocument();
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
    expect(cleanupMock).toHaveBeenCalledWith(
      '60000000-0000-4000-8000-000000000001',
      'merchant-1',
      { merchantSlug: 'ogabassey', cart: cartState }
    );
    expect(onCompleted).toHaveBeenCalledWith({
      orderId: '60000000-0000-4000-8000-000000000001',
      orderNumber: 'ORD-707',
    });

    const doneButton = screen.getByRole('button', {
      name: 'Done — return to chat',
    });
    fireEvent.click(doneButton);
    expect(onCloseCard).toHaveBeenCalledTimes(1);
  });

  it('shows a zero-due notice instead of the Oxygen dialog when net_payable is 0', async () => {
    fetchMock.mockResolvedValueOnce(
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
    );
    const onCloseCard = vi.fn();

    render(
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

  it('renders the zero-due notice for settled orders even when net_payable is positive', async () => {
    fetchMock.mockResolvedValueOnce(
      Response.json({
        order: {
          id: '60000000-0000-4000-8000-000000000001',
          payment_method: 'oxygen',
          payment_status: 'paid',
          customer_name: 'Ada Obi',
          customer_email: 'ada@example.com',
          total: 100_000,
          net_payable: 100_000,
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
      await screen.findByText(
        'This order is already covered — no financing is required.'
      )
    ).toBeInTheDocument();
    expect(screen.queryByTestId('oxygen-dialog')).not.toBeInTheDocument();
  });
});
