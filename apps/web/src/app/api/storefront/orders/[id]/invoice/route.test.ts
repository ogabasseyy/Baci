import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { GET } from './route';

const mockRpc = vi.fn();
const mockMerchantMaybeSingle = vi.fn();
const mockGenerateReceiptBlob = vi.fn();
const mockResolveReceiptLogoDataUri = vi.fn();

vi.mock('@/lib/supabase/anon', () => ({
  createAnonClient: () => ({
    rpc: (...args: unknown[]) => mockRpc(...args),
    from: () => ({
      select: () => ({
        eq: () => ({
          maybeSingle: () => mockMerchantMaybeSingle(),
        }),
      }),
    }),
  }),
}));

vi.mock('@/lib/receipt-pdf-generator', () => ({
  generateReceiptBlob: (...args: unknown[]) => mockGenerateReceiptBlob(...args),
  resolveReceiptLogoDataUri: (...args: unknown[]) =>
    mockResolveReceiptLogoDataUri(...args),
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
          subtotal: 2500,
          shipping_cost: 0,
          discount_amount: 0,
          tax_amount: 80,
          total: 2580,
          amount_paid: 0,
          payment_status: 'unpaid',
          payment_method: 'invoice',
          customer_name: 'Ada Okafor',
          customer_email: 'ada@example.com',
          customer_phone: '+2348091234567',
          shipping_address: { city: 'Lagos', country: 'Nigeria' },
          items: [{ product_name: 'Phone', quantity: 1, price: 2500 }],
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
        support_email: 'support@ogabassey.com',
        brand_colors: { primary: '#dc2626', accent: '#f97316' },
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

  it('returns 404 when the tracking token belongs to a different order', async () => {
    mockRpc.mockResolvedValueOnce({
      data: [{ id: '99999999-9999-4999-8999-999999999999' }],
      error: null,
    });

    const response = await GET(makeRequest(), {
      params: Promise.resolve({ id: ORDER_ID }),
    });
    expect(response.status).toBe(404);
    expect(mockGenerateReceiptBlob).not.toHaveBeenCalled();
  });

  it('returns 409 for paid, cancelled, or non-invoice orders', async () => {
    for (const override of [
      { payment_status: 'paid' },
      { payment_status: 'cancelled' },
      { payment_method: 'card' },
    ]) {
      mockRpc.mockResolvedValueOnce({
        data: [
          {
            id: ORDER_ID,
            order_number: 'ORD-1',
            merchant_id: MERCHANT_ID,
            created_at: '2026-12-02T05:45:00.000Z',
            payment_status: 'unpaid',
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

  it('returns a branded proforma PDF for a valid guest tracking token', async () => {
    const response = await GET(makeRequest(), {
      params: Promise.resolve({ id: ORDER_ID }),
    });

    expect(response.status).toBe(200);
    expect(response.headers.get('Content-Type')).toBe('application/pdf');
    expect(response.headers.get('Content-Disposition')).toContain(
      'proforma-ORD-261202-00NP-N.pdf'
    );
    expect(response.headers.get('Cache-Control')).toBe('private, no-store');
    expect(mockGenerateReceiptBlob).toHaveBeenCalledWith(
      expect.objectContaining({
        order_number: 'ORD-261202-00NP-N',
        total: 2580,
        balance: 2580,
        virtual_account: expect.objectContaining({
          account_number: '9988776655',
          bank_name: 'Wema Bank',
        }),
      }),
      expect.objectContaining({
        business_name: 'Ogabassey',
        support_email: 'support@ogabassey.com',
      }),
      expect.objectContaining({ documentKind: 'proforma_invoice' })
    );
  });
});
