import {
  DEFAULT_PROFORMA_INVOICE_DUE_DAYS,
  type ProformaInvoiceDueDays,
} from '@baci/shared/lib';
import { useState } from 'react';

export function useProformaInvoiceState() {
  const [billingCompanyName, setBillingCompanyName] = useState('');
  const [invoiceDueDays, setInvoiceDueDays] = useState<ProformaInvoiceDueDays>(
    DEFAULT_PROFORMA_INVOICE_DUE_DAYS
  );
  return {
    billingCompanyName,
    setBillingCompanyName,
    invoiceDueDays,
    setInvoiceDueDays,
  };
}
