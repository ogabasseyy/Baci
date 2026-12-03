import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  from: vi.fn(),
  printToFileAsync: vi.fn(),
  resolveVirtualAccount: vi.fn(),
  shareAsync: vi.fn(),
}));

vi.mock('react-native', () => ({
  StatusBar: () => null,
  Alert: { alert: vi.fn() },
}));

vi.mock('@/lib/query-client', async () => {
  const { QueryClient } = await import('@tanstack/react-query');
  return { queryClient: new QueryClient() };
});

vi.mock('@/lib/api-client', () => ({ apiClient: vi.fn() }));
vi.mock('./resolveOrderReceiptLogo', () => ({
  resolveOrderReceiptLogo: async () => ({ logoUrl: null }),
}));

vi.mock('@/lib/supabase', () => ({
  supabase: {
    from: mocks.from,
  },
}));

vi.mock('./resolveOrderReceiptVirtualAccount', () => ({
  resolveOrderReceiptVirtualAccount: mocks.resolveVirtualAccount,
}));

vi.mock('expo-print', () => ({
  printToFileAsync: (...args: unknown[]) => mocks.printToFileAsync(...args),
}));

vi.mock('expo-sharing', () => ({
  shareAsync: (...args: unknown[]) => mocks.shareAsync(...args),
}));

vi.mock('expo-file-system', () => ({
  File: class MockFile {
    exists = false;
    type = 'application/pdf';
    uri: string;

    constructor(uri: string) {
      this.uri = uri;
    }

    delete() {
      this.exists = false;
    }

    move(
      destination: { uri?: string } | string,
      _options?: { overwrite?: boolean }
    ) {
      this.uri =
        typeof destination === 'string'
          ? destination
          : (destination.uri ?? this.uri);
    }
  },
}));

import { apiClient } from '@/lib/api-client';
import { createOrderDetailsReceiptActions } from './createOrderDetailsReceiptActions';

describe('createOrderDetailsReceiptActions', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.resolveVirtualAccount.mockResolvedValue(null);
    mocks.from.mockReturnValue({
      select: vi.fn().mockReturnValue({
        eq: vi.fn().mockReturnValue({
          maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
        }),
      }),
    });
    mocks.printToFileAsync.mockResolvedValue({
      uri: 'file:///tmp/receipt.pdf',
    });
    mocks.shareAsync.mockResolvedValue(undefined);
  });

  it('keeps merchant terms when the merchant pages query returns an error', async () => {
    mocks.from.mockReturnValue({
      select: vi.fn().mockReturnValue({
        eq: vi.fn().mockReturnValue({
          maybeSingle: vi.fn().mockResolvedValue({
            data: null,
            error: new Error('query failed'),
          }),
        }),
      }),
    });
    const setIsGeneratingReceipt = vi.fn();
    const setReceiptHtml = vi.fn();
    const setShowReceiptPreview = vi.fn();

    const actions = createOrderDetailsReceiptActions({
      isGeneratingReceipt: false,
      merchant: {
        business_name: 'Baci',
        email: 'merchant@example.com',
        id: 'merchant-1',
        pages: { terms: 'No refunds after pickup.' },
      },
      order: {
        amount_paid: 0,
        balance: 15000,
        created_at: '2024-01-01T00:00:00.000Z',
        customer_email: 'customer@example.com',
        customer_name: 'Ada',
        customer_phone: '08030000000',
        discount_amount: 0,
        id: 'order-1',
        items: [],
        order_number: 'ORD-1',
        payment_status: 'pending',
        shipping_address: null,
        shipping_status: 'pending',
        total: 15000,
        updated_at: '2024-01-01T00:00:00.000Z',
      },
      receiptHtml: '',
      setIsGeneratingReceipt,
      setReceiptHtml,
      setShowReceiptPreview,
    });

    await actions.handleSendReceipt();

    expect(setIsGeneratingReceipt).toHaveBeenNthCalledWith(1, true);
    expect(setReceiptHtml).toHaveBeenCalledWith(
      expect.stringContaining('No refunds after pickup.')
    );
    expect(setShowReceiptPreview).toHaveBeenCalledWith(true);
    expect(setIsGeneratingReceipt).toHaveBeenLastCalledWith(false);
  });

  it.each([
    {
      amountPaid: 0,
      paymentStatus: 'pending',
      invoiceTypeCode: '380',
      title: 'Invoice',
    },
    {
      amountPaid: 15000,
      paymentStatus: 'paid',
      invoiceTypeCode: '381',
      title: 'Credit Note',
    },
  ] as const)('opens the $title preview for the stored invoice kind', async ({
    amountPaid,
    paymentStatus,
    invoiceTypeCode,
    title,
  }) => {
    const setIsGeneratingReceipt = vi.fn();
    const setReceiptHtml = vi.fn();
    const setShowReceiptPreview = vi.fn();

    const actions = createOrderDetailsReceiptActions({
      isGeneratingReceipt: false,
      merchant: {
        business_name: 'Baci',
        email: 'merchant@example.com',
        id: 'merchant-1',
      },
      order: {
        amount_paid: amountPaid,
        balance: 15000 - amountPaid,
        invoice_type_code: invoiceTypeCode,
        created_at: '2024-01-01T00:00:00.000Z',
        customer_email: 'customer@example.com',
        customer_name: 'Ada',
        customer_phone: '08030000000',
        discount_amount: 0,
        id: 'order-1',
        items: [],
        order_number: 'ORD-1',
        payment_status: paymentStatus,
        shipping_address: null,
        shipping_status: 'pending',
        total: 15000,
        updated_at: '2024-01-01T00:00:00.000Z',
      },
      receiptHtml: '',
      setIsGeneratingReceipt,
      setReceiptHtml,
      setShowReceiptPreview,
    });

    await actions.handleSendReceipt();

    expect(setIsGeneratingReceipt).toHaveBeenNthCalledWith(1, true);
    expect(setReceiptHtml.mock.calls[0]?.[0]).toContain(
      `class="doc-title">${title}</div>`
    );
    expect(setShowReceiptPreview).toHaveBeenCalledWith(true);
    expect(setIsGeneratingReceipt).toHaveBeenLastCalledWith(false);
  });
  it('includes saved fulfillment identifiers in the generated receipt html', async () => {
    const setReceiptHtml = vi.fn();

    const actions = createOrderDetailsReceiptActions({
      isGeneratingReceipt: false,
      merchant: {
        business_name: 'Baci',
        email: 'merchant@example.com',
        id: 'merchant-1',
      },
      order: {
        amount_paid: 15000,
        balance: 0,
        created_at: '2024-01-01T00:00:00.000Z',
        customer_email: 'customer@example.com',
        customer_name: 'Ada',
        customer_phone: '08030000000',
        discount_amount: 0,
        fulfillment_details: {
          imei: '353456789012345',
          serialNumber: 'SN-123',
        },
        id: 'order-1',
        items: [],
        order_number: 'ORD-1',
        payment_status: 'paid',
        shipping_address: null,
        shipping_status: 'pending',
        total: 15000,
        updated_at: '2024-01-01T00:00:00.000Z',
      },
      receiptHtml: '',
      setIsGeneratingReceipt: vi.fn(),
      setReceiptHtml,
      setShowReceiptPreview: vi.fn(),
    });

    await actions.handleSendReceipt();

    expect(setReceiptHtml).toHaveBeenCalledWith(
      expect.stringContaining('353456789012345')
    );
    expect(setReceiptHtml.mock.calls[0]?.[0]).not.toContain('SN-123');
  });

  it('attaches item-level fulfillment identifiers to receipt line items', async () => {
    const setReceiptHtml = vi.fn();

    const actions = createOrderDetailsReceiptActions({
      isGeneratingReceipt: false,
      merchant: {
        business_name: 'Baci',
        email: 'merchant@example.com',
        id: 'merchant-1',
      },
      order: {
        amount_paid: 190000,
        balance: 0,
        created_at: '2024-01-01T00:00:00.000Z',
        customer_email: 'customer@example.com',
        customer_name: 'Ada',
        customer_phone: '08030000000',
        discount_amount: 0,
        fulfillment_details: {
          items: [
            {
              orderItemId: 'item-buds',
              productName: 'Samsung Galaxy Buds4 Pro',
              serialNumber: '5CG3274K21',
              unitIndex: 0,
            },
          ],
        },
        id: 'order-1',
        items: [
          {
            id: 'item-buds',
            name: 'Samsung Galaxy Buds4 Pro',
            price: 150000,
            product_id: 'product-buds',
            quantity: 1,
          },
          {
            id: 'item-pen',
            name: 'Hp pen',
            price: 40000,
            product_id: 'product-pen',
            quantity: 1,
          },
        ],
        order_number: 'ORD-1',
        payment_status: 'paid',
        shipping_address: null,
        shipping_status: 'pending',
        total: 190000,
        updated_at: '2024-01-01T00:00:00.000Z',
      },
      receiptHtml: '',
      setIsGeneratingReceipt: vi.fn(),
      setReceiptHtml,
      setShowReceiptPreview: vi.fn(),
    });

    await actions.handleSendReceipt();

    const html = String(setReceiptHtml.mock.calls[0]?.[0] ?? '');
    const budsRow =
      (html.match(/<tr[\s\S]*?<\/tr>/g) ?? []).find((row) =>
        row.includes('Samsung Galaxy Buds4 Pro')
      ) ?? '';
    const penRow =
      (html.match(/<tr[\s\S]*?<\/tr>/g) ?? []).find((row) =>
        row.includes('Hp pen')
      ) ?? '';

    expect(budsRow).toContain('5CG3274K21');
    expect(budsRow).toContain('device-id-ticket');
    expect(penRow).not.toContain('5CG3274K21');
  });

  it('uses published receipt policy links for a signed-in merchant preview', async () => {
    const setReceiptHtml = vi.fn();
    vi.mocked(apiClient).mockResolvedValueOnce({
      receiptPolicyLinks: { warranty: 'https://ogabassey.com/warranty' },
      proformaPolicyLinks: { terms: 'https://ogabassey.com/terms' },
    });

    const actions = createOrderDetailsReceiptActions({
      isGeneratingReceipt: false,
      merchant: {
        business_name: 'Ogabassey',
        email: 'merchant@example.com',
        id: 'merchant-1',
        slug: 'ogabassey',
      },
      order: {
        amount_paid: 15000,
        balance: 0,
        created_at: '2024-01-01T00:00:00.000Z',
        customer_email: 'customer@example.com',
        customer_name: 'Ada',
        customer_phone: '08030000000',
        discount_amount: 0,
        id: 'order-1',
        items: [],
        order_number: 'ORD-1',
        payment_status: 'paid',
        shipping_address: null,
        shipping_status: 'pending',
        total: 15000,
        updated_at: '2024-01-01T00:00:00.000Z',
      },
      receiptHtml: '',
      setIsGeneratingReceipt: vi.fn(),
      setReceiptHtml,
      setShowReceiptPreview: vi.fn(),
      storeUrl: 'https://ogabassey.com',
    });

    await actions.handleSendReceipt();

    expect(apiClient).toHaveBeenCalledWith(
      '/api/storefront/ogabassey/receipt-policy-links',
      { requiresAuth: false, timeout: 1500 }
    );
    expect(setReceiptHtml.mock.calls[0]?.[0]).toContain('>Warranty Policy</a>');

    expect(setReceiptHtml).toHaveBeenCalledWith(
      expect.stringContaining('https://ogabassey.com/terms')
    );
    expect(setReceiptHtml).toHaveBeenCalledWith(
      expect.stringContaining(
        'By shopping with us, you agree to our terms and conditions and return policies stated below.'
      )
    );
  });

  it('shares the generated receipt pdf when receipt html is available', async () => {
    const actions = createOrderDetailsReceiptActions({
      isGeneratingReceipt: false,
      merchant: {
        business_name: 'Baci',
        email: 'merchant@example.com',
        id: 'merchant-1',
      },
      order: {
        amount_paid: 15000,
        balance: 0,
        created_at: '2024-01-01T00:00:00.000Z',
        customer_email: 'customer@example.com',
        customer_name: 'Ada',
        customer_phone: '08030000000',
        discount_amount: 0,
        id: 'order-1',
        items: [],
        order_number: 'ORD-1',
        payment_status: 'paid',
        shipping_address: null,
        shipping_status: 'pending',
        total: 15000,
        updated_at: '2024-01-01T00:00:00.000Z',
      },
      receiptHtml: '<html><body>receipt</body></html>',
      setIsGeneratingReceipt: vi.fn(),
      setReceiptHtml: vi.fn(),
      setShowReceiptPreview: vi.fn(),
    });

    await actions.handleShareReceiptPdf();

    expect(mocks.printToFileAsync).toHaveBeenCalledWith({
      html: '<html><body>receipt</body></html>',
    });
    expect(mocks.shareAsync).toHaveBeenCalledTimes(1);
  });

  it('renders the manual issue date instead of the creation date', async () => {
    const setReceiptHtml = vi.fn();

    const actions = createOrderDetailsReceiptActions({
      isGeneratingReceipt: false,
      merchant: {
        business_name: 'Baci',
        email: 'merchant@example.com',
        id: 'merchant-1',
      },
      order: {
        amount_paid: 15000,
        balance: 0,
        created_at: '2024-03-05T10:00:00.000Z',
        transaction_date: '2024-02-03T10:00:00.000Z',
        invoice_issue_date: '2024-02-03',
        customer_email: 'customer@example.com',
        customer_name: 'Ada',
        customer_phone: '08030000000',
        discount_amount: 0,
        id: 'order-1',
        items: [],
        order_number: 'ORD-1',
        payment_status: 'paid',
        shipping_address: null,
        shipping_status: 'pending',
        total: 15000,
        updated_at: '2024-03-05T10:00:00.000Z',
      },
      receiptHtml: '',
      setIsGeneratingReceipt: vi.fn(),
      setReceiptHtml,
      setShowReceiptPreview: vi.fn(),
    });

    await actions.handleSendReceipt();

    // Backdated manual order: the receipt shows the February issue date
    // without a transaction time, not the March recording date.
    expect(setReceiptHtml).toHaveBeenCalledWith(
      expect.stringContaining('<div class="doc-date">3 Feb 2024</div>')
    );
  });

  it('uses the order creation date in the shared receipt filename', async () => {
    const actions = createOrderDetailsReceiptActions({
      isGeneratingReceipt: false,
      merchant: {
        business_name: 'Baci',
        email: 'merchant@example.com',
        id: 'merchant-1',
      },
      order: {
        amount_paid: 15000,
        balance: 0,
        created_at: '2024-01-01T00:00:00.000Z',
        customer_email: 'customer@example.com',
        customer_name: 'Ada Customer',
        customer_phone: '08030000000',
        discount_amount: 0,
        id: 'order-1',
        items: [],
        order_number: 'ORD-1',
        payment_status: 'paid',
        shipping_address: null,
        shipping_status: 'pending',
        total: 15000,
        updated_at: '2024-01-02T00:00:00.000Z',
      },
      receiptHtml: '<html><body>receipt</body></html>',
      setIsGeneratingReceipt: vi.fn(),
      setReceiptHtml: vi.fn(),
      setShowReceiptPreview: vi.fn(),
    });

    await actions.handleShareReceiptPdf();

    expect(mocks.shareAsync).toHaveBeenCalledWith(
      expect.stringContaining('Baci_Receipt_Ada-Customer_01-Jan-2024.pdf'),
      expect.any(Object)
    );
  });

  it('uses the manual issue date in the shared receipt filename', async () => {
    const actions = createOrderDetailsReceiptActions({
      isGeneratingReceipt: false,
      merchant: {
        business_name: 'Baci',
        email: 'merchant@example.com',
        id: 'merchant-1',
      },
      order: {
        amount_paid: 15000,
        balance: 0,
        created_at: '2024-03-05T10:00:00.000Z',
        transaction_date: '2024-02-03T10:00:00.000Z',
        invoice_issue_date: '2024-02-03',
        customer_email: 'customer@example.com',
        customer_name: 'Ada Customer',
        customer_phone: '08030000000',
        discount_amount: 0,
        id: 'order-1',
        items: [],
        order_number: 'ORD-1',
        payment_status: 'paid',
        shipping_address: null,
        shipping_status: 'pending',
        total: 15000,
        updated_at: '2024-03-05T10:00:00.000Z',
      },
      receiptHtml: '<html><body>receipt</body></html>',
      setIsGeneratingReceipt: vi.fn(),
      setReceiptHtml: vi.fn(),
      setShowReceiptPreview: vi.fn(),
    });

    await actions.handleShareReceiptPdf();

    // Date-only issue dates render in UTC so the filename keeps the exact
    // selected calendar day in every timezone.
    expect(mocks.shareAsync).toHaveBeenCalledWith(
      expect.stringContaining('Baci_Receipt_Ada-Customer_03-Feb-2024.pdf'),
      expect.any(Object)
    );
  });
});
