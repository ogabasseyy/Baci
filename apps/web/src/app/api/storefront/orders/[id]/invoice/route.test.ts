import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { GET } from './route';

const mockRpc = vi.fn();
const mockMerchantMaybeSingle = vi.fn();
const mockMerchantFilter = vi.fn();
const mockGenerateReceiptBlob = vi.fn();
const mockResolveReceiptLogoDataUri = vi.fn();
const mockCheckGuestInvoiceRateLimit = vi.fn();

vi.mock('@/lib/storefront-trust/receipt-policy-links', () => ({
  loadPublicProformaPolicyLinks: vi.fn(async () => ({
    terms: 'https://ogabassey.com/terms',
  })),
}));

vi.mock('@/lib/supabase/anon', () => ({
  createAnonClient: () => ({
    rpc: (...args: unknown[]) => mockRpc(...args),
    from: () => ({
      select: () => {
        const query = {
          eq: (...args: unknown[]) => {
            mockMerchantFilter(...args);
            return query;
          },
          maybeSingle: () => mockMerchantMaybeSingle(),
        };
        return query;
      },
    }),
  }),
}));

vi.mock('@/lib/receipt-pdf-generator', () => ({
  generateReceiptBlob: (...args: unknown[]) => mockGenerateReceiptBlob(...args),
  resolveReceiptLogoDataUri: (...args: unknown[]) =>
    mockResolveReceiptLogoDataUri(...args),
}));

vi.mock('./guest-invoice-rate-limit', () => ({
  checkGuestInvoiceRateLimit: (...args: unknown[]) =>
    mockCheckGuestInvoiceRateLimit(...args),
}));

vi.mock('@/lib/logger', () => ({
  logger: { warn: vi.fn(), error: vi.fn(), info: vi.fn() },
}));

const ORDER_ID = '11111111-1111-4111-8111-111111111111';
const MERCHANT_ID = '22222222-2222-4222-8222-222222222222';

function makeRequest(query = 'merchant_slug=ogabassey&token=track-123') {
  return new NextRequest(
    `https://ogabassey.com/api/storefront/orders/${ORDER_ID}/invoice?${query}`
  );
}

describe('GET /api/storefront/orders/[id]/invoice', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockCheckGuestInvoiceRateLimit.mockResolvedValue({
      allowed: true,
      limit: 5,
      remaining: 4,
      resetTime: Date.now() + 60_000,
    });
    mockResolveReceiptLogoDataUri.mockResolvedValue(null);
    mockGenerateReceiptBlob.mockResolvedValue(
      new Blob(['%PDF-1.4'], { type: 'application/pdf' })
    );
    mockRpc.mockResolvedValue({
      data: [
        {
          id: ORDER_ID,
          order_number: 'ORD-261202-00NP-N',
          merchant_id: MERCHANT_ID,
          created_at: '2026-12-02T05:45:00.000Z',
          currency: 'NGN',
          subtotal: 2600,
          shipping_cost: 0,
          gift_wrapping_fee: 500,
          discount_amount: 0,
          tax_amount: 80,
          total: 3180,
          amount_paid: 0,
          wallet_ledger_used: 0,
          savings_ledger_used: 0,
          payment_status: 'unpaid',
          shipping_status: 'pending',
          payment_method: 'invoice',
          billing_company_name: 'Access Bank Plc',
          customer_name: 'Ada Okafor',
          customer_email: 'ada@example.com',
          customer_phone: '+2348091234567',
          shipping_address: {
            address: '14 Admiralty Way',
            city: 'Lagos',
            postalCode: '100001',
            countryCode: 'NG',
          },
          items: [
            {
              product_name: 'Phone',
              condition: 'open_box',
              variant_name: '256GB / Blue',
              fulfillment_data: { imei: '000000000000000' },
              quantity: 1,
              price: 2500,
              assurance_fee: 100,
              line_extension_amount: 2600,
            },
          ],
          payment_accounts: [
            {
              account_name: 'Ogabassey / Ada',
              account_number: '9988776655',
              bank_name: 'Wema Bank',
              provider: 'paystack',
              status: 'active',
            },
          ],
        },
      ],
      error: null,
    });
    mockMerchantMaybeSingle.mockResolvedValue({
      data: {
        id: MERCHANT_ID,
        slug: 'ogabassey',
        business_name: 'Ogabassey',
        business_type: 'electronics',
        support_email: 'support@ogabassey.com',
        brand_colors: { primary: '#dc2626', accent: '#111827' },
        bank_account_number: '0640123456',
        bank_name: 'GTBank',
      },
      error: null,
    });
  });

  it('returns 400 for an invalid order ID or missing token', async () => {
    const badId = await GET(makeRequest(), {
      params: Promise.resolve({ id: 'not-a-uuid' }),
    });
    expect(badId.status).toBe(400);

    const missingToken = await GET(makeRequest('merchant_slug=ogabassey'), {
      params: Promise.resolve({ id: ORDER_ID }),
    });
    expect(missingToken.status).toBe(400);
  });

  it('returns 404 when the tracking token belongs to a different order or merchant slug mismatches', async () => {
    mockRpc.mockResolvedValueOnce({
      data: [{ id: '99999999-9999-4999-8999-999999999999' }],
      error: null,
    });

    const wrongOrder = await GET(makeRequest(), {
      params: Promise.resolve({ id: ORDER_ID }),
    });
    expect(wrongOrder.status).toBe(404);

    mockMerchantMaybeSingle.mockResolvedValueOnce({
      data: { id: MERCHANT_ID, slug: 'other-store' },
      error: null,
    });
    const wrongSlug = await GET(makeRequest(), {
      params: Promise.resolve({ id: ORDER_ID }),
    });
    expect(wrongSlug.status).toBe(404);
    expect(mockGenerateReceiptBlob).not.toHaveBeenCalled();
  });

  it('returns 409 for paid, partially paid, refunded, credited, cancelled, or non-invoice orders', async () => {
    for (const override of [
      { payment_status: 'paid' },
      { payment_status: 'partially_paid' },
      { payment_status: 'refunded' },
      { payment_status: 'cancelled' },
      { payment_status: 'canceled' },
      { shipping_status: 'cancelled' },
      { amount_paid: 500 },
      { wallet_ledger_used: 500 },
      { savings_ledger_used: 500 },
      { payment_method: 'card' },
    ]) {
      mockRpc.mockResolvedValueOnce({
        data: [
          {
            id: ORDER_ID,
            order_number: 'ORD-1',
            merchant_id: MERCHANT_ID,
            created_at: '2026-12-02T05:45:00.000Z',
            total: 3080,
            amount_paid: 0,
            payment_status: 'unpaid',
            shipping_status: 'pending',
            payment_method: 'invoice',
            ...override,
          },
        ],
        error: null,
      });

      const response = await GET(makeRequest(), {
        params: Promise.resolve({ id: ORDER_ID }),
      });
      expect(response.status).toBe(409);
    }
  });

  it('does not render an invoice for an unpublished storefront', async () => {
    mockMerchantMaybeSingle.mockResolvedValueOnce({ data: null, error: null });

    const response = await GET(makeRequest(), {
      params: Promise.resolve({ id: ORDER_ID }),
    });

    expect(response.status).toBe(404);
    expect(mockMerchantFilter).toHaveBeenCalledWith('is_published', true);
    expect(mockGenerateReceiptBlob).not.toHaveBeenCalled();
  });

  it('returns 429 when the per-order Chromium render quota is exceeded', async () => {
    mockCheckGuestInvoiceRateLimit.mockResolvedValueOnce({
      allowed: false,
      limit: 5,
      remaining: 0,
      resetTime: Date.now() + 60_000,
    });

    const response = await GET(makeRequest(), {
      params: Promise.resolve({ id: ORDER_ID }),
    });
    expect(response.status).toBe(429);
    expect(mockRpc).not.toHaveBeenCalled();
    expect(mockGenerateReceiptBlob).not.toHaveBeenCalled();
  });

  it('returns a branded proforma PDF with gift wrapping and due date for a valid guest token', async () => {
    const response = await GET(makeRequest(), {
      params: Promise.resolve({ id: ORDER_ID }),
    });

    expect(response.status).toBe(200);
    expect(response.headers.get('Content-Type')).toBe('application/pdf');
    expect(response.headers.get('Content-Disposition')).toContain(
      'proforma-ORD-261202-00NP-N.pdf'
    );
    expect(response.headers.get('Cache-Control')).toBe('private, no-store');
    expect(response.headers.get('Referrer-Policy')).toBe('no-referrer');
    expect(mockGenerateReceiptBlob).toHaveBeenCalledWith(
      expect.objectContaining({
        order_number: 'ORD-261202-00NP-N',
        billing_company_name: 'Access Bank Plc',
        customer_phone: '+2348091234567',
        total: 3180,
        gift_wrapping_fee: 500,
        balance: 3180,
        items: [
          expect.objectContaining({
            product_name: 'Phone',
            condition: 'open_box',
            variant_name: '256GB / Blue',
            line_extension_amount: 2500,
          }),
          expect.objectContaining({
            product_name: 'Ogabassey Assurance',
            line_extension_amount: 100,
            vat_category_code: 'O',
          }),
        ],
        shipping_address: expect.objectContaining({
          address_line1: '14 Admiralty Way',
          city: 'Lagos',
          postal_code: '100001',
          country: 'NG',
        }),
        virtual_account: expect.objectContaining({
          account_number: '9988776655',
          bank_name: 'Wema Bank',
        }),
      }),
      expect.objectContaining({
        business_name: 'Ogabassey',
        business_type: 'electronics',
        support_email: 'support@ogabassey.com',
      }),
      expect.objectContaining({
        documentKind: 'proforma_invoice',
        proformaPolicyLinks: { terms: 'https://ogabassey.com/terms' },
        dueDate: expect.any(String),
      })
    );
    expect(
      mockGenerateReceiptBlob.mock.calls[0][0].items[0]
    ).not.toHaveProperty('fulfillment_details');
    expect(
      mockGenerateReceiptBlob.mock.calls[0][0].items[0]
    ).not.toHaveProperty('fulfillment_data');
  });
});
