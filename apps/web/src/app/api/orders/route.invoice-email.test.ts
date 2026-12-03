import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createInvoiceEmailSupabaseMock } from './route.invoice-email-fixture.test-support';
import {
  authenticateApiRequest,
  mockGeneratePaymentAccount,
  mockGenerateReceiptBlob,
  mockNotifyNewInvoice,
  mockNotifyNewOrder,
  mockResolveReceiptLogoDataUri,
  mockSendEmail,
  NextRequest,
  POST,
} from './route.order-test-mocks.test-support';
import {
  baseOrderPayload,
  MERCHANT_ID,
  primeAdminOrderCurrencyRead,
} from './route.redvault-pilot-fixtures.test-support';

vi.mock('@/lib/storefront-trust/receipt-policy-links', () => ({
  loadPublicProformaPolicyLinks: vi.fn(async () => undefined),
}));

const { generateOrderConfirmationEmail } = await import(
  '@/lib/email-templates'
);
const { reservePaystackDvaAssignment } = await import(
  '@/lib/payments/reserve-paystack-dva-assignment'
);

describe('POST /api/orders — invoice payment email attachment', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    primeAdminOrderCurrencyRead();
    mockResolveReceiptLogoDataUri.mockResolvedValue(
      'data:image/png;base64,AA=='
    );
  });

  it('generates a branded PDF invoice and attaches it to the confirmation email when payment method is invoice', async () => {
    // Round 3 reads persisted invoice items through the proof-bound
    // get_invoice_artifact_order_items RPC (tracking token authorizes the
    // read): empty first read exercises the retry, the second serves the
    // canonical snapshot.
    const supabase = createInvoiceEmailSupabaseMock();
    const supabaseMod = await import('@/lib/supabase/server');
    vi.mocked(supabaseMod.createClient).mockImplementation(
      () => supabase as unknown as never
    );
    vi.mocked(authenticateApiRequest).mockResolvedValue({
      user: null,
      error: null,
      supabase: supabase as unknown as never,
    });

    const request = new NextRequest('http://localhost/api/orders', {
      method: 'POST',
      body: JSON.stringify({
        ...baseOrderPayload,
        items: [
          {
            ...baseOrderPayload.items[0],
            has_assurance: true,
          },
        ],
        payment_method: 'invoice',
        shipping_address: {
          ...baseOrderPayload.shipping_address,
          country: 'Canada',
          countryCode: 'CA',
          postalCode: 'M5V 3L9',
        },
      }),
    });

    const response = await POST(request);
    expect(response.status).toBe(201);

    // Wait for the async after() block to settle (yield to the event loop)
    await vi.waitFor(() => expect(mockSendEmail).toHaveBeenCalled(), {
      timeout: 1000,
    });
    await vi.waitFor(() => expect(mockNotifyNewInvoice).toHaveBeenCalled(), {
      timeout: 1000,
    });
    expect(mockNotifyNewInvoice).toHaveBeenCalledWith(
      MERCHANT_ID,
      'order-id',
      'ORD-123',
      'Test Customer',
      1050,
      {
        currency: 'NGN',
        preferenceClient: supabase,
      }
    );
    expect(mockNotifyNewOrder).not.toHaveBeenCalled();
    // The canonical snapshot loads through the proof-bound RPC, authorized
    // by the creation tracking token — never the admin order_items read.
    const artifactReads = (
      supabase.rpc.mock.calls as unknown as [string, unknown][]
    ).filter(([name]) => name === 'get_invoice_artifact_order_items');
    expect(artifactReads).toHaveLength(2);
    expect(artifactReads[0]?.[1]).toEqual({
      p_order_id: 'order-id',
      p_tracking_token: 'track-invoice-1',
    });

    // Assert sendEmail was called with the branded invoice attachment. The
    // checkout payload does not currently collect a buyer Peppol endpoint, so
    // XML/compliance text is intentionally withheld for this fixture.
    expect(mockSendEmail).toHaveBeenCalledWith(
      expect.objectContaining({
        to: 'customer@example.com',
        subject: expect.stringContaining('Proforma Invoice Generated'),
        attachments: [
          expect.objectContaining({
            name: expect.stringMatching(/^proforma-ORD-.*\.pdf$/),
            mime_type: 'application/pdf',
            content: expect.any(String), // base64 string
          }),
        ],
      })
    );
    // The body must match the proforma subject: quotation semantics, not
    // confirmed-order copy (the template module is mocked here, so assert
    // the wiring; copy is covered in order-confirmation.test.ts).
    expect(generateOrderConfirmationEmail).toHaveBeenCalledWith(
      expect.objectContaining({ documentKind: 'proforma' })
    );
    // The tracking link cannot take payment, so the provisioned DVA must
    // reach the email body as bank-transfer payment instructions.
    expect(generateOrderConfirmationEmail).toHaveBeenCalledWith(
      expect.objectContaining({
        virtualAccount: {
          accountName: 'OgaBassey-Test',
          accountNumber: '1234567890',
          bankName: 'Wema Bank',
        },
      })
    );
    // Transfer instructions charge the outstanding balance (no credit
    // applied in this fixture, so the full order total).
    expect(generateOrderConfirmationEmail).toHaveBeenCalledWith(
      expect.objectContaining({ amountDue: 1050 })
    );

    // Assert DVA generation was automatically triggered
    expect(mockGeneratePaymentAccount).toHaveBeenCalledWith(
      expect.objectContaining({
        email: 'customer@example.com',
        firstName: 'Test',
        lastName: 'Customer',
        phone: '08012345678',
        orderId: 'order-id',
      })
    );
    expect(mockGenerateReceiptBlob).toHaveBeenCalledWith(
      expect.objectContaining({
        order_number: 'ORD-123',
        payment_status: 'unpaid',
        virtual_account: expect.objectContaining({
          account_number: '1234567890',
          bank_name: 'Wema Bank',
        }),
      }),
      expect.objectContaining({
        business_name: 'Test Merchant',
        vat_registration_status: 'registered',
      }),
      expect.objectContaining({
        complianceNote: undefined,
        documentKind: 'proforma_invoice',
        invoiceTypeCode: '325',
        invoiceNotes: undefined,
        logoDataUri: 'data:image/png;base64,AA==',
        paymentTerms: undefined,
        taxSubtotals: expect.any(Array),
      })
    );
    const lastReceiptBlobCall = mockGenerateReceiptBlob.mock.calls.at(
      -1
    ) as unknown as [
      unknown,
      unknown,
      {
        documentDate: Date;
        dueDate: Date;
      },
    ];
    const pdfOptions = lastReceiptBlobCall[2];
    const receiptOrder = lastReceiptBlobCall[0] as {
      shipping_address?: { country?: string; postal_code?: string } | null;
      items?: Array<{
        description?: string;
        line_extension_amount?: number;
      }>;
    };
    expect(receiptOrder.shipping_address?.country).toBe('CA');
    expect(receiptOrder.shipping_address?.postal_code).toBe('M5V 3L9');
    expect(receiptOrder.items).toMatchObject([
      { line_extension_amount: 1000 },
      {
        product_name: 'Ogabassey Assurance',
        line_extension_amount: 50,
        vat_category_code: 'O',
        vat_amount: 0,
      },
    ]);
    expect(pdfOptions.documentDate).toBeInstanceOf(Date);
    expect(pdfOptions.dueDate).toBeInstanceOf(Date);
    expect(pdfOptions.dueDate.getTime()).toBe(
      pdfOptions.documentDate.getTime() + 14 * 24 * 60 * 60 * 1000
    );

    // Assert the auto-generated DVA was reserved through the proof-bound
    // RPC with the shared expiry contract (round 3: no admin upsert).
    expect(vi.mocked(reservePaystackDvaAssignment)).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        orderId: 'order-id',
        accountNumber: '1234567890',
        bankName: 'Wema Bank',
        accountName: 'OgaBassey-Test',
        expiresAt: expect.any(String),
      })
    );
    const reservationAssignment = vi.mocked(reservePaystackDvaAssignment).mock
      .calls[0]?.[1] as { expiresAt: string };
    expect(Date.parse(reservationAssignment.expiresAt)).toBe(
      pdfOptions.dueDate.getTime()
    );
    expect(supabase.rpc).toHaveBeenCalledWith(
      'insert_invoice_reminder',
      expect.objectContaining({
        p_order_id: 'order-id',
        p_tracking_token: 'track-invoice-1',
      })
    );
    expect(supabase.from).not.toHaveBeenCalledWith('order_payment_accounts');
  });
});
