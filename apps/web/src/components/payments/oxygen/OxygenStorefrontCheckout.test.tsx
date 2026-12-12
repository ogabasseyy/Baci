import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  auth: vi.fn(),
  select: vi.fn(),
  one: vi.fn(),
  eq: vi.fn(),
  from: vi.fn(),
  walletLedger: vi.fn(),
  savingsLedger: vi.fn(),
}));
vi.mock('server-only', () => ({}));
vi.mock('next/navigation', () => ({
  notFound: () => {
    throw new Error('not found');
  },
}));
vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({
    auth: { getUser: mocks.auth },
    from: mocks.from,
  }),
}));
vi.mock('@/lib/payments/oxygen/customer-prefill', () => ({
  readOxygenCustomerPrefill: async () => ({
    first_name: 'Saved',
    last_name: 'Profile',
  }),
}));
vi.mock('@/components/storefront/ogabassey/pages/checkout-page', () => ({
  CheckoutPage: ({
    oxygenStep,
    oxygenSummary,
  }: {
    oxygenStep: React.ReactNode;
    oxygenSummary: React.ReactNode;
  }) => (
    <main>
      {oxygenStep}
      {oxygenSummary}
    </main>
  ),
}));
vi.mock('./OxygenRecoverySignIn', () => ({
  OxygenRecoverySignIn: () => <p>Sign in to resume</p>,
}));
vi.mock('./OxygenProviderFlow', () => ({
  OxygenProviderFlow: ({
    orderId,
    prefill,
    productAmount,
    products,
    onCanChooseAnotherPaymentMethodChange,
  }: {
    orderId: string;
    productAmount?: number;
    products?: { name: string; imageUrl?: string | null }[];
    prefill?: { first_name?: string };
    onCanChooseAnotherPaymentMethodChange?: (canChoose: boolean) => void;
  }) => (
    <p>
      Verify {orderId} for {prefill?.first_name}
      <span>Plan amount: {productAmount}</span>
      <span>
        Financed product: {products?.[0]?.name} {products?.[0]?.imageUrl}
      </span>
      <button
        type="button"
        onClick={() => onCanChooseAnotherPaymentMethodChange?.(true)}
      >
        Confirm pre-booking step
      </button>
    </p>
  ),
}));

import { OxygenStorefrontCheckout } from './OxygenStorefrontCheckout';

const id = '6974e8cc-4e90-4ca9-b2cf-aa2abaf461df';
beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function () {
    this.setAttribute('open', '');
  };
  vi.clearAllMocks();
  const query = {
    select: mocks.select,
    eq: mocks.eq,
    maybeSingle: mocks.one,
  };
  const createLedgerQuery = (resolver: () => Promise<unknown>) => {
    interface LedgerChain extends Promise<unknown> {
      select: () => LedgerChain;
      eq: () => LedgerChain;
    }
    const chain: LedgerChain = Object.assign(resolver(), {
      select: (): LedgerChain => chain,
      eq: (): LedgerChain => chain,
    });
    return chain;
  };
  mocks.select.mockReturnValue(query);
  mocks.eq.mockReturnValue(query);
  mocks.walletLedger.mockResolvedValue({ data: [], error: null });
  mocks.savingsLedger.mockResolvedValue({ data: [], error: null });
  mocks.from.mockImplementation((table: string) => {
    if (table === 'customer_wallet_transactions') {
      return createLedgerQuery(() => mocks.walletLedger());
    }
    if (table === 'customer_savings_redemptions') {
      return createLedgerQuery(() => mocks.savingsLedger());
    }
    return query;
  });
  mocks.auth.mockResolvedValue({
    data: { user: { id: 'customer' } },
    error: null,
  });
  mocks.one.mockResolvedValue({
    error: null,
    data: {
      id,
      merchant_id: 'merchant',
      customer_id: 'customer-row',
      payment_method: 'oxygen',
      customers: {
        id: 'customer-row',
        merchant_id: 'merchant',
        user_id: 'customer',
      },
      customer_name: 'Ada Buyer',
      customer_email: 'ada@example.com',
      currency: 'NGN',
      subtotal: 400000,
      shipping_fee: 0,
      tax_amount: 0,
      total: 400000,
      order_items: [
        {
          id,
          name: 'Saved phone',
          quantity: 1,
          price: 400000,
          image_url: null,
          products: { images: ['https://cdn.example.com/saved.jpg'] },
        },
      ],
    },
  });
  mocks.one.mockResolvedValueOnce({
    data: {
      id,
      customer_id: 'customer-row',
      merchant_id: 'merchant',
      payment_method: 'oxygen',
    },
    error: null,
  });
  mocks.one.mockResolvedValueOnce({
    data: { id: 'customer-row', merchant_id: 'merchant', user_id: 'customer' },
    error: null,
  });
});
it('rejects another customer even when database policies return the row', async () => {
  mocks.one.mockReset();
  mocks.one.mockResolvedValueOnce({
    data: {
      id,
      customer_id: 'other-customer',
      merchant_id: 'merchant',
      payment_method: 'oxygen',
      customer_name: 'Other Buyer',
      customer_email: 'other@example.com',
      currency: 'NGN',
      subtotal: 1,
      shipping_fee: 0,
      tax_amount: 0,
      total: 1,
      order_items: [],
    },
    error: null,
  });
  mocks.one.mockResolvedValueOnce({
    data: {
      id: 'other-customer',
      merchant_id: 'merchant',
      user_id: 'someone-else',
    },
    error: null,
  });
  await expect(
    OxygenStorefrontCheckout({
      orderId: id,
      merchantId: 'merchant',
      merchantSlug: 'shop',
    })
  ).rejects.toThrow('not found');
  expect(mocks.from).toHaveBeenCalledTimes(2);
  expect(mocks.select).toHaveBeenNthCalledWith(
    1,
    'id, customer_id, merchant_id, payment_method'
  );
  expect(mocks.select).toHaveBeenNthCalledWith(2, 'id, merchant_id, user_id');
});
it('rejects a changed customer binding on the detailed read', async () => {
  mocks.one
    .mockReset()
    .mockResolvedValueOnce({
      data: {
        id,
        customer_id: 'customer-row',
        merchant_id: 'merchant',
        payment_method: 'oxygen',
      },
      error: null,
    })
    .mockResolvedValueOnce({
      data: {
        id: 'customer-row',
        merchant_id: 'merchant',
        user_id: 'customer',
      },
      error: null,
    })
    .mockResolvedValueOnce({
      data: {
        id,
        customer_id: 'customer-row',
        merchant_id: 'merchant',
        payment_method: 'oxygen',
        customers: {
          id: 'customer-row',
          merchant_id: 'merchant',
          user_id: 'someone-else',
        },
        customer_name: 'Ada Buyer',
        customer_email: 'ada@example.com',
        currency: 'NGN',
        subtotal: 1,
        shipping_fee: 0,
        tax_amount: 0,
        total: 1,
        order_items: [],
      },
      error: null,
    });
  await expect(
    OxygenStorefrontCheckout({
      orderId: id,
      merchantId: 'merchant',
      merchantSlug: 'shop',
    })
  ).rejects.toThrow('not found');
});
it('resumes the merchant-scoped order and displays persisted totals and checkout contact', async () => {
  const checkout = await OxygenStorefrontCheckout({
    orderId: id,
    merchantId: 'merchant',
    merchantSlug: 'shop',
  });
  expect(checkout.props.verifiedOxygenOrderId).toBe(id);
  render(checkout);
  expect(mocks.eq).toHaveBeenCalledWith('merchant_id', 'merchant');
  expect(mocks.eq).toHaveBeenCalledWith('id', id);
  expect(mocks.eq).toHaveBeenCalledWith('payment_method', 'oxygen');
  expect(mocks.from.mock.calls.map(([table]) => table)).toEqual([
    'orders',
    'customers',
    'orders',
    'customer_wallet_transactions',
    'customer_savings_redemptions',
  ]);
  expect(screen.getByText('Saved phone')).toBeVisible();
  expect(screen.getByText('Qty: 1')).toBeVisible();
  expect(screen.getByRole('img', { name: 'Saved phone' })).toBeInTheDocument();
  expect(
    screen.getByRole('region', { name: 'Saved order summary' })
  ).toHaveTextContent('₦400,000.00');
  expect(screen.getByText(`Verify ${id} for Ada`)).toBeVisible();
  expect(screen.getByText('Plan amount: 400000')).toBeVisible();
  expect(
    screen.getByText(
      'Financed product: Saved phone https://cdn.example.com/saved.jpg'
    )
  ).toBeVisible();
});
it('refuses an order missing under caller RLS or belonging to a different merchant', async () => {
  mocks.one.mockReset().mockResolvedValue({ data: null, error: null });
  await expect(
    OxygenStorefrontCheckout({
      orderId: id,
      merchantId: 'other',
      merchantSlug: 'other',
    })
  ).rejects.toThrow('not found');
});
it('allows sign-in before checkout without reading private order data', async () => {
  mocks.auth.mockResolvedValue({ data: { user: null }, error: null });
  const checkout = await OxygenStorefrontCheckout({
    orderId: id,
    merchantId: 'merchant',
    merchantSlug: 'shop',
  });
  expect(checkout.props.verifiedOxygenOrderId).toBeUndefined();
  render(checkout);
  expect(screen.getByText('Sign in to resume')).toBeVisible();
  expect(mocks.from).not.toHaveBeenCalled();
});
it('passes net payable amount after store credit to OxygenApplicationDialog', async () => {
  mocks.one
    .mockReset()
    .mockResolvedValueOnce({
      data: {
        id,
        customer_id: 'customer-row',
        merchant_id: 'merchant',
        payment_method: 'oxygen',
      },
      error: null,
    })
    .mockResolvedValueOnce({
      data: {
        id: 'customer-row',
        merchant_id: 'merchant',
        user_id: 'customer',
      },
      error: null,
    })
    .mockResolvedValueOnce({
      data: {
        id,
        customer_id: 'customer-row',
        merchant_id: 'merchant',
        payment_method: 'oxygen',
        customers: {
          id: 'customer-row',
          merchant_id: 'merchant',
          user_id: 'customer',
        },
        customer_name: 'Ada Buyer',
        customer_email: 'ada@example.com',
        currency: 'NGN',
        subtotal: 400000,
        shipping_fee: 0,
        tax_amount: 0,
        total: 400000,
        amount_paid: 150000,
        wallet_amount_used: 150000,
        order_items: [],
      },
      error: null,
    });
  const checkout = await OxygenStorefrontCheckout({
    orderId: id,
    merchantId: 'merchant',
    merchantSlug: 'shop',
  });
  render(checkout);
  expect(screen.getByText('Plan amount: 250000')).toBeVisible();
});

it('renders zero due summary without Oxygen financing when store credit reduces unpaid net payable to zero', async () => {
  mocks.one
    .mockReset()
    .mockResolvedValueOnce({
      data: {
        id,
        customer_id: 'customer-row',
        merchant_id: 'merchant',
        payment_method: 'oxygen',
      },
      error: null,
    })
    .mockResolvedValueOnce({
      data: {
        id: 'customer-row',
        merchant_id: 'merchant',
        user_id: 'customer',
      },
      error: null,
    })
    .mockResolvedValueOnce({
      data: {
        id,
        customer_id: 'customer-row',
        merchant_id: 'merchant',
        payment_method: 'oxygen',
        payment_status: 'unpaid',
        customers: {
          id: 'customer-row',
          merchant_id: 'merchant',
          user_id: 'customer',
        },
        customer_name: 'Ada Buyer',
        customer_email: 'ada@example.com',
        currency: 'NGN',
        subtotal: 400000,
        shipping_fee: 0,
        tax_amount: 0,
        total: 400000,
        amount_paid: 400000,
        wallet_amount_used: 400000,
        order_items: [],
      },
      error: null,
    });
  const checkout = await OxygenStorefrontCheckout({
    orderId: id,
    merchantId: 'merchant',
    merchantSlug: 'shop',
  });
  render(checkout);
  expect(screen.queryByText(/Plan amount:/i)).toBeNull();
  expect(screen.getByText(/fully covered by store credit/i)).toBeVisible();
  expect(screen.getByText('Amount due').parentElement).toHaveTextContent(
    '₦0.00'
  );
});

it('does not treat settled gateway amount_paid as store credit for paid or bnpl_approved orders', async () => {
  mocks.one
    .mockReset()
    .mockResolvedValueOnce({
      data: {
        id,
        customer_id: 'customer-row',
        merchant_id: 'merchant',
        payment_method: 'oxygen',
      },
      error: null,
    })
    .mockResolvedValueOnce({
      data: {
        id: 'customer-row',
        merchant_id: 'merchant',
        user_id: 'customer',
      },
      error: null,
    })
    .mockResolvedValueOnce({
      data: {
        id,
        customer_id: 'customer-row',
        merchant_id: 'merchant',
        payment_method: 'oxygen',
        payment_status: 'bnpl_approved',
        customers: {
          id: 'customer-row',
          merchant_id: 'merchant',
          user_id: 'customer',
        },
        customer_name: 'Ada Buyer',
        customer_email: 'ada@example.com',
        currency: 'NGN',
        subtotal: 400000,
        shipping_fee: 0,
        tax_amount: 0,
        total: 400000,
        amount_paid: 400000,
        wallet_amount_used: 150000,
        order_items: [],
      },
      error: null,
    });
  const checkout = await OxygenStorefrontCheckout({
    orderId: id,
    merchantId: 'merchant',
    merchantSlug: 'shop',
  });
  render(checkout);
  const summary = screen.getByRole('region', { name: 'Saved order summary' });
  expect(summary).toHaveTextContent('-₦150,000.00');
  expect(summary).toHaveTextContent('₦250,000.00');
  expect(screen.queryByText(/Plan amount:/i)).toBeNull();
  expect(screen.getByText(/already been completed/i)).toBeVisible();
});

it('falls back to wallet and savings ledger rows when order credit columns are zero', async () => {
  mocks.walletLedger.mockResolvedValueOnce({
    data: [
      {
        amount: 100000,
        source_type: 'order_redemption',
        type: 'redemption',
        status: 'completed',
      },
    ],
    error: null,
  });
  mocks.savingsLedger.mockResolvedValueOnce({
    data: [{ amount: 50000, metadata: {} }],
    error: null,
  });
  mocks.one
    .mockReset()
    .mockResolvedValueOnce({
      data: {
        id,
        customer_id: 'customer-row',
        merchant_id: 'merchant',
        payment_method: 'oxygen',
      },
      error: null,
    })
    .mockResolvedValueOnce({
      data: {
        id: 'customer-row',
        merchant_id: 'merchant',
        user_id: 'customer',
      },
      error: null,
    })
    .mockResolvedValueOnce({
      data: {
        id,
        customer_id: 'customer-row',
        merchant_id: 'merchant',
        payment_method: 'oxygen',
        payment_status: 'unpaid',
        customers: {
          id: 'customer-row',
          merchant_id: 'merchant',
          user_id: 'customer',
        },
        customer_name: 'Ada Buyer',
        customer_email: 'ada@example.com',
        currency: 'NGN',
        subtotal: 400000,
        shipping_fee: 0,
        tax_amount: 0,
        total: 400000,
        amount_paid: 100000,
        wallet_amount_used: 100000,
        order_items: [],
      },
      error: null,
    });
  const checkout = await OxygenStorefrontCheckout({
    orderId: id,
    merchantId: 'merchant',
    merchantSlug: 'shop',
  });
  render(checkout);
  const summary = screen.getByRole('region', { name: 'Saved order summary' });
  expect(summary).toHaveTextContent('-₦150,000.00');
  expect(summary).toHaveTextContent('₦250,000.00');
  expect(screen.getByText('Plan amount: 250000')).toBeVisible();
});

it('subtracts device savings ledger credit on settled bnpl_approved orders', async () => {
  mocks.savingsLedger.mockResolvedValueOnce({
    data: [{ amount: 150000 }],
    error: null,
  });
  mocks.one
    .mockReset()
    .mockResolvedValueOnce({
      data: {
        id,
        customer_id: 'customer-row',
        merchant_id: 'merchant',
        payment_method: 'oxygen',
      },
      error: null,
    })
    .mockResolvedValueOnce({
      data: {
        id: 'customer-row',
        merchant_id: 'merchant',
        user_id: 'customer',
      },
      error: null,
    })
    .mockResolvedValueOnce({
      data: {
        id,
        customer_id: 'customer-row',
        merchant_id: 'merchant',
        payment_method: 'oxygen',
        payment_status: 'bnpl_approved',
        customers: {
          id: 'customer-row',
          merchant_id: 'merchant',
          user_id: 'customer',
        },
        customer_name: 'Ada Buyer',
        customer_email: 'ada@example.com',
        currency: 'NGN',
        subtotal: 400000,
        shipping_fee: 0,
        tax_amount: 0,
        total: 400000,
        amount_paid: 400000,
        wallet_amount_used: 0,
        order_items: [],
      },
      error: null,
    });
  const checkout = await OxygenStorefrontCheckout({
    orderId: id,
    merchantId: 'merchant',
    merchantSlug: 'shop',
  });
  render(checkout);
  const summary = screen.getByRole('region', { name: 'Saved order summary' });
  expect(summary).toHaveTextContent('-₦150,000.00');
  expect(summary).toHaveTextContent('₦250,000.00');
  expect(screen.queryByText(/Plan amount:/i)).toBeNull();
  expect(screen.getByText(/already been completed/i)).toBeVisible();
});

it('renders zero due summary without financing for a pending Oxygen order covered 100% by store credit', async () => {
  mocks.one
    .mockReset()
    .mockResolvedValueOnce({
      data: {
        id,
        customer_id: 'customer-row',
        merchant_id: 'merchant',
        payment_method: 'oxygen',
      },
      error: null,
    })
    .mockResolvedValueOnce({
      data: {
        id: 'customer-row',
        merchant_id: 'merchant',
        user_id: 'customer',
      },
      error: null,
    })
    .mockResolvedValueOnce({
      data: {
        id,
        customer_id: 'customer-row',
        merchant_id: 'merchant',
        payment_method: 'oxygen',
        payment_status: 'pending',
        customers: {
          id: 'customer-row',
          merchant_id: 'merchant',
          user_id: 'customer',
        },
        customer_name: 'Ada Buyer',
        customer_email: 'ada@example.com',
        currency: 'NGN',
        subtotal: 400000,
        shipping_fee: 0,
        tax_amount: 0,
        total: 400000,
        amount_paid: 400000,
        wallet_amount_used: 400000,
        order_items: [],
      },
      error: null,
    });
  const checkout = await OxygenStorefrontCheckout({
    orderId: id,
    merchantId: 'merchant',
    merchantSlug: 'shop',
  });
  render(checkout);
  expect(screen.queryByText(/Plan amount:/i)).toBeNull();
  expect(screen.getByText(/fully covered by store credit/i)).toBeVisible();
  expect(screen.getByText('Amount due').parentElement).toHaveTextContent(
    '₦0.00'
  );
});

it('ignores reversed or non-completed wallet/savings ledger rows on Oxygen resume', async () => {
  mocks.walletLedger.mockResolvedValueOnce({
    data: [
      {
        amount: 100000,
        source_type: 'order_redemption',
        type: 'redemption',
        status: 'completed',
      },
      {
        amount: 50000,
        source_type: 'order_redemption',
        type: 'redemption',
        status: 'pending',
      },
      {
        amount: 100000,
        source_type: 'order_reversal',
        type: 'credit',
        status: 'completed',
      },
    ],
    error: null,
  });
  mocks.savingsLedger.mockResolvedValueOnce({
    data: [
      {
        amount: 50000,
        metadata: { reversed_at: '2026-11-25T10:00:00Z' },
      },
    ],
    error: null,
  });
  mocks.one
    .mockReset()
    .mockResolvedValueOnce({
      data: {
        id,
        customer_id: 'customer-row',
        merchant_id: 'merchant',
        payment_method: 'oxygen',
      },
      error: null,
    })
    .mockResolvedValueOnce({
      data: {
        id: 'customer-row',
        merchant_id: 'merchant',
        user_id: 'customer',
      },
      error: null,
    })
    .mockResolvedValueOnce({
      data: {
        id,
        customer_id: 'customer-row',
        merchant_id: 'merchant',
        payment_method: 'oxygen',
        payment_status: 'unpaid',
        customers: {
          id: 'customer-row',
          merchant_id: 'merchant',
          user_id: 'customer',
        },
        customer_name: 'Ada Buyer',
        customer_email: 'ada@example.com',
        currency: 'NGN',
        subtotal: 400000,
        shipping_fee: 0,
        tax_amount: 0,
        total: 400000,
        amount_paid: 100000,
        wallet_amount_used: 100000,
        order_items: [],
      },
      error: null,
    });
  const checkout = await OxygenStorefrontCheckout({
    orderId: id,
    merchantId: 'merchant',
    merchantSlug: 'shop',
  });
  render(checkout);
  expect(screen.getByText('Plan amount: 400000')).toBeVisible();
});

it('does not render OxygenApplicationDialog for already-settled paid orders with partial store credit', async () => {
  mocks.walletLedger.mockResolvedValueOnce({
    data: [
      {
        amount: 100000,
        source_type: 'order_redemption',
        type: 'redemption',
        status: 'completed',
      },
    ],
    error: null,
  });
  mocks.one
    .mockReset()
    .mockResolvedValueOnce({
      data: {
        id,
        customer_id: 'customer-row',
        merchant_id: 'merchant',
        payment_method: 'oxygen',
      },
      error: null,
    })
    .mockResolvedValueOnce({
      data: {
        id: 'customer-row',
        merchant_id: 'merchant',
        user_id: 'customer',
      },
      error: null,
    })
    .mockResolvedValueOnce({
      data: {
        id,
        customer_id: 'customer-row',
        merchant_id: 'merchant',
        payment_method: 'oxygen',
        payment_status: 'paid',
        customers: {
          id: 'customer-row',
          merchant_id: 'merchant',
          user_id: 'customer',
        },
        customer_name: 'Ada Buyer',
        customer_email: 'ada@example.com',
        currency: 'NGN',
        subtotal: 400000,
        shipping_fee: 0,
        tax_amount: 0,
        total: 400000,
        amount_paid: 400000,
        wallet_amount_used: 100000,
        order_items: [],
      },
      error: null,
    });
  const checkout = await OxygenStorefrontCheckout({
    orderId: id,
    merchantId: 'merchant',
    merchantSlug: 'shop',
  });
  render(checkout);
  expect(screen.queryByText(/Plan amount:/i)).toBeNull();
  expect(screen.getByText(/already been completed/i)).toBeVisible();
});

it('navigates back to storefront checkout with orderId from the dialog-closed fallback', async () => {
  const assign = vi.fn();
  const originalLocation = window.location;
  const originalShowModal = HTMLDialogElement.prototype.showModal;
  const originalClose = HTMLDialogElement.prototype.close;
  HTMLDialogElement.prototype.showModal = function () {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function () {
    this.removeAttribute('open');
    this.dispatchEvent(new Event('close'));
  };
  Object.defineProperty(window, 'location', {
    configurable: true,
    value: { ...originalLocation, assign },
  });
  try {
    const checkout = await OxygenStorefrontCheckout({
      orderId: id,
      merchantId: 'merchant',
      merchantSlug: 'shop',
    });
    render(checkout);

    fireEvent.click(
      screen.getByRole('button', { name: 'Confirm pre-booking step' })
    );
    fireEvent.click(screen.getByRole('button', { name: 'Close application' }));
    fireEvent.click(
      screen.getByRole('button', { name: 'Choose another payment method' })
    );
    expect(assign).toHaveBeenCalledWith(
      `/shop/checkout?orderId=${encodeURIComponent(id)}`
    );
  } finally {
    Object.defineProperty(window, 'location', {
      configurable: true,
      value: originalLocation,
    });
    HTMLDialogElement.prototype.showModal = originalShowModal;
    HTMLDialogElement.prototype.close = originalClose;
  }
});
