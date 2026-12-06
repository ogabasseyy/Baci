import { DEFAULT_PROFORMA_INVOICE_DUE_DAYS } from '@baci/shared/lib';
import { act, renderHook } from '@testing-library/react-native';
import { useProformaInvoiceState } from './use-proforma-invoice-state';

describe('useProformaInvoiceState', () => {
  it('initializes with an empty company name and the 14-day default due preset', () => {
    const { result } = renderHook(() => useProformaInvoiceState());

    expect(result.current.billingCompanyName).toBe('');
    expect(result.current.invoiceDueDays).toBe(
      DEFAULT_PROFORMA_INVOICE_DUE_DAYS
    );
  });

  it('updates billingCompanyName and invoiceDueDays independently', () => {
    const { result } = renderHook(() => useProformaInvoiceState());

    act(() => {
      result.current.setBillingCompanyName('Acme Nigeria Ltd');
      result.current.setInvoiceDueDays(3);
    });

    expect(result.current.billingCompanyName).toBe('Acme Nigeria Ltd');
    expect(result.current.invoiceDueDays).toBe(3);

    act(() => {
      result.current.setInvoiceDueDays(7);
    });

    expect(result.current.billingCompanyName).toBe('Acme Nigeria Ltd');
    expect(result.current.invoiceDueDays).toBe(7);
  });
});
