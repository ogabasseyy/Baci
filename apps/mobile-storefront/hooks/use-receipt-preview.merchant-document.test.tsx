import { expect, it, jest } from '@jest/globals';
import { act, renderHook } from '@testing-library/react-native';
import { useReceiptPreview } from './use-receipt-preview';
import { unpaidProformaDetail } from './use-receipt-preview.test-fixture';

let mockReceiptDetail: Record<string, unknown> | null = null;
let mockMerchantInfoIsStale = false;
const mockRefreshMerchantInfo = jest.fn<() => Promise<void>>();

jest.mock('./use-receipts', () => ({
  useMerchantReceiptInfo: () => ({
    isStale: mockMerchantInfoIsStale,
    refetch: mockRefreshMerchantInfo,
    data: {
      business_name: 'Baci Store',
      logo_url: null,
      email: 'merchant@example.com',
      phone: null,
      support_email: null,
      support_phone: null,
      business_address: null,
      cac_rc_number: null,
      tax_identification_number: null,
      legal_entity_name: null,
      brand_colors: null,
      vat_registration_status: null,
      vat_rate: null,
      bank_code: '999',
      bank_account_number: '1234567890',
      bank_name: 'Baci Bank',
      bank_account_name: 'Baci Store Ltd',
      social_media: null,
      pages: null,
      proforma_policy_links: { terms: 'https://example.com/terms' },
    },
  }),
  useReceiptDetail: () => ({ data: mockReceiptDetail }),
}));

it('opens without stale policy links and adds them after a refresh', async () => {
  mockReceiptDetail = unpaidProformaDetail('NGN');
  mockMerchantInfoIsStale = true;
  let finishRefresh = () => {};
  mockRefreshMerchantInfo.mockReturnValueOnce(
    new Promise<void>((resolve) => {
      finishRefresh = resolve;
    })
  );
  try {
    const { result, rerender } = renderHook(() =>
      useReceiptPreview({ documentKind: 'proforma' })
    );

    act(() => result.current.openPreviewByOrderId('order-1'));
    expect(result.current.isOpen).toBe(true);
    expect(result.current.isLoading).toBe(false);
    expect(result.current.html).not.toContain('https://example.com/terms');

    mockMerchantInfoIsStale = false;
    await act(async () => finishRefresh());
    rerender(undefined);
    expect(result.current.isOpen).toBe(true);
    expect(result.current.html).toContain('https://example.com/terms');
  } finally {
    mockMerchantInfoIsStale = false;
  }
});

it('keeps the modal and printed document labelled Invoice for a paid invoice request', () => {
  mockReceiptDetail = {
    ...unpaidProformaDetail('NGN'),
    payment_status: 'paid',
    invoice_issue_date: '2026-03-04',
    customer_phone: '+2348000000123',
  };
  const preview = renderHook(() =>
    useReceiptPreview({ documentKind: 'invoice' })
  );
  act(() => {
    preview.result.current.openPreviewByOrderId('order-1');
  });

  expect(preview.result.current.documentKind).toBe('invoice');
  expect(preview.result.current.html).toContain(
    '<div class="doc-title">Invoice</div>'
  );
  expect(preview.result.current.html).toContain('4 Mar 2026');
  expect(preview.result.current.html).toContain('Phone: +2348000000123');
});

it('normalizes nullable transaction_type values before rendering payment history', () => {
  mockReceiptDetail = {
    ...unpaidProformaDetail('NGN'),
    payment_status: 'paid',
    transactions: [
      {
        amount: 5000,
        created_at: null,
        description: null,
        transaction_type: 'refund',
        status: 'completed',
        metadata: { payment_method: 'bank_transfer' },
      },
      {
        amount: 10000,
        created_at: null,
        description: 'Settlement',
        transaction_type: null,
        metadata: null,
      },
    ],
  };

  const preview = renderHook(() => useReceiptPreview());
  act(() => {
    preview.result.current.openPreviewByOrderId('order-1');
  });

  expect(preview.result.current.html).toContain('Refund');
  expect(preview.result.current.html).toContain('Bank Transfer');
  expect(preview.result.current.html).toContain('Settlement');
});
