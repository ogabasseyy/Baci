import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { buildPayerHandoff } from './order-success-payer-handoff';
import { OrderSuccessPayerHandoff } from './order-success-payer-handoff-view';

function baseOrder(overrides: Record<string, unknown> = {}) {
  return {
    id: 'order-1',
    order_number: 'BAC-001',
    total: 5000,
    amount_paid: 0,
    payment_status: 'pending',
    payment_method: 'payforme',
    shipping_status: 'pending',
    currency: 'NGN',
    virtual_account: {
      bank_name: 'Paystack',
      account_name: 'BACI Test',
      account_number: '0123456789',
    },
    ...overrides,
  } as never;
}

function unpaidHandoff() {
  return buildPayerHandoff({
    order: baseOrder(),
    payerNameParam: 'Zain',
    type: 'payforme',
  });
}

describe('OrderSuccessPayerHandoff', () => {
  it('renders nothing when the handoff is suppressed', () => {
    const { container } = render(
      <OrderSuccessPayerHandoff
        handoff={{ ...unpaidHandoff(), isPayForMeUnpaid: false }}
        order={baseOrder()}
        payerDetailsCopied={false}
        onCopied={() => {}}
      />
    );

    expect(container).toBeEmptyDOMElement();
  });

  it('renders the amount, order, and transfer details with a copy button', () => {
    const onCopied = vi.fn();
    render(
      <OrderSuccessPayerHandoff
        handoff={unpaidHandoff()}
        order={baseOrder()}
        payerDetailsCopied={false}
        onCopied={onCopied}
      />
    );

    expect(screen.getByText('Payment details for Zain')).toBeInTheDocument();
    expect(screen.getByText('BAC-001')).toBeInTheDocument();
    expect(screen.getByText('0123456789')).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: /copy payment details/i })
    ).toBeInTheDocument();
  });

  it('copies the details text on click', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.assign(window.navigator, { clipboard: { writeText } });
    const onCopied = vi.fn();
    render(
      <OrderSuccessPayerHandoff
        handoff={unpaidHandoff()}
        order={baseOrder()}
        payerDetailsCopied={false}
        onCopied={onCopied}
      />
    );

    fireEvent.click(
      screen.getByRole('button', { name: /copy payment details/i })
    );
    await screen.findByText('0123456789');
    expect(writeText).toHaveBeenCalledTimes(1);
    expect(onCopied).toHaveBeenCalledWith(true);
  });

  it('renders the shareable Pay for Me link with Copy Payment Link and Share on WhatsApp', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.assign(window.navigator, { clipboard: { writeText } });
    const onCopied = vi.fn();
    const orderWithLink = baseOrder({
      pay_for_me_token: 'pfm_0123456789abcdef0123456789abcdef',
    });
    const handoff = buildPayerHandoff({
      order: orderWithLink,
      payerNameParam: 'Tunde',
      type: 'payforme',
      origin: 'https://ogabassey.com',
    });

    render(
      <OrderSuccessPayerHandoff
        handoff={handoff}
        order={orderWithLink}
        payerDetailsCopied={false}
        onCopied={onCopied}
      />
    );

    expect(screen.getByText('Payment link for Tunde')).toBeInTheDocument();
    expect(
      screen.getByText(
        'https://ogabassey.com/pay-for-me/pfm_0123456789abcdef0123456789abcdef'
      )
    ).toBeInTheDocument();
    expect(
      screen.getByRole('link', { name: /share on whatsapp/i })
    ).toHaveAttribute('href', expect.stringContaining('wa.me'));

    fireEvent.click(screen.getByRole('button', { name: /copy payment link/i }));
    await screen.findByText('Payment link for Tunde');
    expect(writeText).toHaveBeenCalledWith(
      'https://ogabassey.com/pay-for-me/pfm_0123456789abcdef0123456789abcdef'
    );
    expect(onCopied).toHaveBeenCalledWith(true);
  });

  it('reports false when clipboard API is unavailable', async () => {
    const originalClipboard = window.navigator.clipboard;
    Object.defineProperty(window.navigator, 'clipboard', {
      configurable: true,
      value: undefined,
    });
    try {
      const onCopied = vi.fn();
      const orderWithLink = baseOrder({
        pay_for_me_token: 'pfm_0123456789abcdef0123456789abcdef',
      });
      const handoff = buildPayerHandoff({
        order: orderWithLink,
        payerNameParam: 'Tunde',
        type: 'payforme',
        origin: 'https://ogabassey.com',
      });

      render(
        <OrderSuccessPayerHandoff
          handoff={handoff}
          order={orderWithLink}
          payerDetailsCopied={false}
          onCopied={onCopied}
        />
      );

      fireEvent.click(
        screen.getByRole('button', { name: /copy payment link/i })
      );
      expect(onCopied).toHaveBeenCalledWith(false);
    } finally {
      Object.defineProperty(window.navigator, 'clipboard', {
        configurable: true,
        value: originalClipboard,
      });
    }
  });
});
