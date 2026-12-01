import { normalizeBillingCompanyName } from './normalize-billing-company-name';

/**
 * Format the customer-facing "Billed To" headline for invoices and receipts.
 * When a financing bank or company name is present, renders
 * "{Company Name} for {Customer Name}" without duplicating identical names.
 */
export function formatReceiptBilledToName(
  customerName: string | null | undefined,
  billingCompanyName?: string | null
): string {
  const company = normalizeBillingCompanyName(billingCompanyName);
  const customer = customerName?.trim().replace(/\s+/g, ' ') || '';

  if (company && customer) {
    if (company.toLowerCase() === customer.toLowerCase()) {
      return company;
    }
    return `${company} for ${customer}`;
  }

  return company || customer;
}
