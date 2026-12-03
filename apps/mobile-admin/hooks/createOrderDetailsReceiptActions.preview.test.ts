import { beforeEach, describe, expect, it, vi } from 'vitest';
import { resetReceiptActionMocks } from './createOrderDetailsReceiptActions.test-support';

const { createOrderDetailsReceiptActions } = await import(
  './createOrderDetailsReceiptActions'
);
const { apiClient } = await import('@/lib/api-client');

describe('createOrderDetailsReceiptActions preview', () => {
  beforeEach(resetReceiptActionMocks);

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
});
