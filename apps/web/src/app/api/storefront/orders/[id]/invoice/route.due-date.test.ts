import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { GET } from './route';
import { guestTrackingResult } from './route.test-fixture';

const mockRpc = vi.fn();
const mockMerchantMaybeSingle = vi.fn();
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
          eq: () => query,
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

function makeRequest() {
  return new NextRequest(
    `https://ogabassey.com/api/storefront/orders/${ORDER_ID}/invoice?merchant_slug=ogabassey&token=valid-tracking-token`
  );
}

describe('GET /api/storefront/orders/[id]/invoice — payment due date', () => {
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
    mockMerchantMaybeSingle.mockResolvedValue({
      data: {
        id: MERCHANT_ID,
        slug: 'ogabassey',
        business_name: 'Ogabassey',
        business_type: 'electronics',
        support_email: 'support@ogabassey.com',
      },
      error: null,
    });
  });

  it('uses persisted payment_due_date when no one-time account overrides it', async () => {
    const baseTracking = guestTrackingResult(ORDER_ID, MERCHANT_ID);
    mockRpc.mockResolvedValue({
      data: [
        {
          ...baseTracking.data[0],
          payment_due_date: '2026-12-09',
          payment_accounts: [],
        },
      ],
      error: null,
    });

    const response = await GET(makeRequest(), {
      params: Promise.resolve({ id: ORDER_ID }),
    });

    expect(response.status).toBe(200);
    expect(mockGenerateReceiptBlob).toHaveBeenCalledWith(
      expect.objectContaining({ payment_due_date: '2026-12-09' }),
      expect.anything(),
      expect.objectContaining({ dueDate: '2026-12-09' })
    );
  });

  it('keeps persisted payment_due_date as the single canonical due date even when an active one-time account exists', async () => {
    const oneTimeExpiry = new Date(
      Date.now() + 72 * 60 * 60 * 1000
    ).toISOString();
    const baseTracking = guestTrackingResult(ORDER_ID, MERCHANT_ID);
    mockRpc.mockResolvedValue({
      data: [
        {
          ...baseTracking.data[0],
          payment_due_date: '2026-12-20',
          payment_accounts: [
            {
              account_number: '1000000201',
              bank_name: 'Pocket',
              account_name: 'Ogabassey/Store',
              provider: 'one_time',
              created_at: new Date().toISOString(),
              expires_at: oneTimeExpiry,
            },
          ],
        },
      ],
      error: null,
    });

    const response = await GET(makeRequest(), {
      params: Promise.resolve({ id: ORDER_ID }),
    });

    expect(response.status).toBe(200);
    expect(mockGenerateReceiptBlob).toHaveBeenCalledWith(
      expect.objectContaining({ payment_due_date: '2026-12-20' }),
      expect.anything(),
      expect.objectContaining({ dueDate: '2026-12-20' })
    );
  });

  it('falls back to one-time account expires_at consistently across receiptOrder and dueDate when payment_due_date is absent', async () => {
    const oneTimeExpiry = new Date(
      Date.now() + 72 * 60 * 60 * 1000
    ).toISOString();
    const baseTracking = guestTrackingResult(ORDER_ID, MERCHANT_ID);
    mockRpc.mockResolvedValue({
      data: [
        {
          ...baseTracking.data[0],
          payment_due_date: null,
          payment_accounts: [
            {
              account_number: '1000000201',
              bank_name: 'Pocket',
              account_name: 'Ogabassey/Store',
              provider: 'one_time',
              created_at: new Date().toISOString(),
              expires_at: oneTimeExpiry,
            },
          ],
        },
      ],
      error: null,
    });

    const response = await GET(makeRequest(), {
      params: Promise.resolve({ id: ORDER_ID }),
    });

    expect(response.status).toBe(200);
    expect(mockGenerateReceiptBlob).toHaveBeenCalledWith(
      expect.objectContaining({ payment_due_date: oneTimeExpiry }),
      expect.anything(),
      expect.objectContaining({ dueDate: oneTimeExpiry })
    );
  });
});
