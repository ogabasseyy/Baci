import { type Mock, vi } from 'vitest';

export const OXYGEN_TEST_ORDER_ID = '6974e8cc-4e90-4ca9-b2cf-aa2abaf461df';

export interface OxygenCheckoutMocks {
  auth: Mock;
  select: Mock;
  one: Mock;
  eq: Mock;
  from: Mock;
  walletLedger: Mock;
  savingsLedger: Mock;
}

export function resetOxygenCheckoutMocks(mocks: OxygenCheckoutMocks) {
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

  mockOxygenOrderReads(mocks, {
    amount_paid: undefined,
    wallet_amount_used: undefined,
    order_items: [
      {
        id: OXYGEN_TEST_ORDER_ID,
        name: 'Saved phone',
        quantity: 1,
        price: 400000,
        image_url: null,
        products: { images: ['https://cdn.example.com/saved.jpg'] },
      },
    ],
  });
}

export function mockOxygenOrderReads(
  mocks: OxygenCheckoutMocks,
  orderOverrides: Record<string, unknown> = {}
) {
  mocks.one
    .mockReset()
    .mockResolvedValueOnce({
      data: {
        id: OXYGEN_TEST_ORDER_ID,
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
        id: OXYGEN_TEST_ORDER_ID,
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
        order_items: [],
        ...orderOverrides,
      },
      error: null,
    });
}
