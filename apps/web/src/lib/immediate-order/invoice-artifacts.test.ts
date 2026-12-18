import { beforeEach, describe, expect, it, vi } from 'vitest';
import { provisionInvoiceMethodDva } from '@/lib/provision-invoice-method-dva';
import { generateReceiptBlob } from '@/lib/receipt-pdf-generator';
import { buildImmediateInvoiceArtifacts } from './invoice-artifacts';
import { loadPersistedInvoiceOrderItems } from './persisted-invoice-items';
import { provisionOgabasseyPiggyvestInvoiceAccount } from './provision-ogabassey-piggyvest-invoice-account';

vi.mock('@/lib/storefront-trust/receipt-policy-links', () => ({
  loadPublicProformaPolicyLinks: vi.fn(async () => ({
    terms: 'https://ogabassey.com/terms',
  })),
}));

vi.mock('@/lib/receipt-html-to-pdf', () => ({
  renderHtmlToPdf: vi.fn(async () => new TextEncoder().encode('%PDF-TEST')),
}));
vi.mock('@/lib/receipt-pdf-generator', async (importOriginal) => {
  const actual = (await importOriginal()) as Record<string, unknown> & {
    generateReceiptBlob: typeof generateReceiptBlob;
  };
  return {
    ...actual,
    generateReceiptBlob: vi.fn(actual.generateReceiptBlob),
  };
});
vi.mock('./persisted-invoice-items', () => ({
  loadPersistedInvoiceOrderItems: vi.fn(),
}));
vi.mock('./provision-ogabassey-piggyvest-invoice-account', () => ({
  provisionOgabasseyPiggyvestInvoiceAccount: vi.fn(async () => ({
    outcome: 'fallback',
  })),
}));

vi.mock('@/lib/provision-invoice-method-dva', () => ({
  provisionInvoiceMethodDva: vi.fn(),
}));

vi.mock('@/lib/logger', () => ({
  logger: { error: vi.fn(), info: vi.fn(), warn: vi.fn() },
}));

const mockedLoadItems = vi.mocked(loadPersistedInvoiceOrderItems);
const mockedProvisionDva = vi.mocked(provisionInvoiceMethodDva);
const mockedProvisionPiggyvest = vi.mocked(
  provisionOgabasseyPiggyvestInvoiceAccount
);

const mockRpc = vi.fn(async () => ({ error: null, data: null }));

function baseContext() {
  mockRpc.mockClear();
  return {
    supabase: { rpc: mockRpc },
    order: {
      id: 'order-1',
      amount_paid: 0,
      created_at: '2026-01-01T00:00:00.000Z',
      currency: 'NGN',
    },
    orderNum: 'BAC-001',
    merchant: { business_name: 'Test Store', slug: 'test-store' },
    merchantId: 'merchant-1',
    customerEmail: 'buyer@example.com',
    customerName: 'Ada Buyer',
    customerPhone: '08010000000',
    effectivePaymentMethod: 'invoice',
    orderTotal: 5000,
    orderSubtotal: 4500,
    orderShippingFee: 500,
    orderCurrency: 'NGN',
    amountDueToGateway: 5000,
    savingsAmountUsed: 0,
    walletAmountUsed: 0,
    isWalletFullyPaid: false,
    isQuizVoucherFullyPaid: false,
    idempotencyReplayed: false,
    emailData: { customerName: 'Ada Buyer' },
    immediateEmail: {
      documentKind: 'confirmation',
      isPaidForEmail: false,
      subject: 'Order confirmed',
    },
    replyToEmail: 'support@test.store',
    paymentLink: 'https://pay.example.com/o/order-1',
    trackingToken: 'tok-1',
    shippingAddress: {
      address: '12 Market St',
      city: 'Lagos',
      state: 'Lagos',
    },
  } as never;
}

describe('buildImmediateInvoiceArtifacts', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('rejects when persisted items are unavailable so the claim stays retryable', async () => {
    mockedLoadItems.mockResolvedValue(null);

    await expect(buildImmediateInvoiceArtifacts(baseContext())).rejects.toThrow(
      'PERSISTED_INVOICE_ITEMS_UNAVAILABLE'
    );
    expect(mockedProvisionDva).not.toHaveBeenCalled();
  });

  it('still resolves when the auxiliary reminder insert fails', async () => {
    mockedLoadItems.mockResolvedValue([
      {
        id: 'item-1',
        product_id: 'p1',
        name: 'Phone',
        productName: undefined,
        condition: undefined,
        variantName: undefined,
        variant_name: undefined,
        quantity: 1,
        price: 5000,
      },
    ]);
    mockedProvisionDva.mockResolvedValue({ outcome: 'skipped' });
    mockRpc.mockRejectedValueOnce(new Error('reminder boom'));

    const result = await buildImmediateInvoiceArtifacts(baseContext());

    expect(result.attachments?.[0]?.mime_type).toBe('application/pdf');
  });

  it('logs the reminder through the proof-bound insert', async () => {
    mockedLoadItems.mockResolvedValue([
      {
        id: 'item-1',
        product_id: 'p1',
        name: 'Phone',
        productName: undefined,
        condition: undefined,
        variantName: undefined,
        variant_name: undefined,
        quantity: 1,
        price: 5000,
      },
    ]);
    mockedProvisionDva.mockResolvedValue({ outcome: 'skipped' });

    const result = await buildImmediateInvoiceArtifacts(baseContext());

    expect(mockRpc).toHaveBeenCalledWith('insert_invoice_reminder', {
      p_channel: 'email',
      p_order_id: 'order-1',
      p_payment_link: 'https://pay.example.com/o/order-1',
      p_tracking_token: 'tok-1',
    });
    expect(result.attachments?.[0]?.mime_type).toBe('application/pdf');
  });

  it('skips competing Paystack DVA when PiggyVest is pending or payment_received without suppressing the invoice email', async () => {
    mockedLoadItems.mockResolvedValue([
      {
        id: 'item-1',
        product_id: 'p1',
        name: 'Phone',
        productName: undefined,
        condition: undefined,
        variantName: undefined,
        variant_name: undefined,
        quantity: 1,
        price: 5000,
      },
    ]);
    mockedProvisionPiggyvest.mockResolvedValueOnce({ outcome: 'pending' });
    const pendingResult = await buildImmediateInvoiceArtifacts(baseContext());
    expect(pendingResult.attachments?.[0]?.mime_type).toBe('application/pdf');
    expect(mockedProvisionDva).not.toHaveBeenCalled();

    mockedProvisionPiggyvest.mockResolvedValueOnce({
      outcome: 'payment_received',
    });
    const receivedResult = await buildImmediateInvoiceArtifacts(baseContext());
    expect(receivedResult.attachments?.[0]?.mime_type).toBe('application/pdf');
    expect(mockedProvisionDva).not.toHaveBeenCalled();
  });

  it('preserves persisted payment_due_date over one-time account expiry and aligns receiptOrder when absent', async () => {
    mockedLoadItems.mockResolvedValue([
      {
        id: 'item-1',
        product_id: 'p1',
        name: 'Phone',
        productName: undefined,
        condition: undefined,
        variantName: undefined,
        variant_name: undefined,
        quantity: 1,
        price: 5000,
      },
    ]);
    const oneTimeExpiry = '2026-01-04T00:00:00.000Z';
    mockedProvisionPiggyvest.mockResolvedValue({
      outcome: 'active',
      virtualAccount: {
        account_number: '1000000201',
        bank_name: 'Pocket',
        account_name: 'Ogabassey',
      },
      expiresAt: oneTimeExpiry,
    });

    const ctxWithDueDate = baseContext() as Record<string, unknown>;
    (ctxWithDueDate.order as Record<string, unknown>).payment_due_date =
      '2026-01-15';
    await buildImmediateInvoiceArtifacts(ctxWithDueDate as never);

    expect(generateReceiptBlob).toHaveBeenLastCalledWith(
      expect.objectContaining({ payment_due_date: '2026-01-15' }),
      expect.anything(),
      expect.objectContaining({
        dueDate: new Date('2026-01-15T00:00:00.000Z'),
      })
    );

    const ctxWithoutDueDate = baseContext();
    await buildImmediateInvoiceArtifacts(ctxWithoutDueDate);

    expect(generateReceiptBlob).toHaveBeenLastCalledWith(
      expect.objectContaining({ payment_due_date: oneTimeExpiry }),
      expect.anything(),
      expect.objectContaining({
        dueDate: new Date(oneTimeExpiry),
      })
    );
  });
});
