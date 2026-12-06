'use client';

import {
  computeProformaInvoiceDueAt,
  DEFAULT_PROFORMA_INVOICE_DUE_DAYS,
  formatProformaDueDateLabel,
  PROFORMA_INVOICE_DUE_DAY_PRESETS,
  type ProformaInvoiceDueDays,
} from '@baci/shared';

interface ProformaInvoiceFieldsProps {
  billingCompanyName?: string;
  setBillingCompanyName?: (v: string) => void;
  invoiceDueDays?: ProformaInvoiceDueDays;
  setInvoiceDueDays?: (v: ProformaInvoiceDueDays) => void;
}

/**
 * Optional company name and payment due-date presets shown inside the
 * storefront "Create Proforma Invoice" checkout panel.
 */
export function ProformaInvoiceFields({
  billingCompanyName = '',
  setBillingCompanyName,
  invoiceDueDays = DEFAULT_PROFORMA_INVOICE_DUE_DAYS,
  setInvoiceDueDays,
}: ProformaInvoiceFieldsProps) {
  const dueDateLabel = formatProformaDueDateLabel(
    computeProformaInvoiceDueAt(new Date(), invoiceDueDays)
  );

  return (
    <div className="space-y-3 pt-1">
      {setBillingCompanyName && (
        <div>
          <label
            htmlFor="invoice-billing-company-name"
            className="block text-xs font-medium text-store-foreground mb-1"
          >
            Company Name{' '}
            <span className="font-normal text-store-background-text/60">
              (Optional)
            </span>
          </label>
          <input
            id="invoice-billing-company-name"
            name="billingCompanyName"
            type="text"
            maxLength={200}
            value={billingCompanyName}
            onChange={(e) => setBillingCompanyName(e.target.value)}
            placeholder="e.g. Acme Corporation Ltd"
            autoComplete="organization"
            className="w-full rounded-lg border border-store-border bg-store-surface px-3 py-2 text-sm text-store-foreground placeholder:text-store-background-text/45 focus:border-store-primary focus:outline-none focus:ring-1 focus:ring-store-primary"
          />
          <p className="mt-1 text-[11px] text-store-background-text/60">
            Shown on your proforma invoice above your name for company or
            procurement billing.
          </p>
        </div>
      )}

      {setInvoiceDueDays && (
        <fieldset>
          <legend className="block text-xs font-medium text-store-foreground mb-1.5">
            Payment Due Date
          </legend>
          <div
            role="radiogroup"
            aria-label="Payment Due Date"
            className="grid grid-cols-4 gap-2"
          >
            {PROFORMA_INVOICE_DUE_DAY_PRESETS.map((preset) => {
              const selected = invoiceDueDays === preset.days;
              return (
                <button
                  key={preset.days}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  onClick={() => setInvoiceDueDays(preset.days)}
                  className={`rounded-lg border px-2.5 py-2 text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-store-primary ${
                    selected
                      ? 'border-store-primary bg-store-primary text-store-primary-text'
                      : 'border-store-border bg-store-surface text-store-foreground hover:border-store-primary/50'
                  }`}
                >
                  {preset.label}
                </button>
              );
            })}
          </div>
          <p className="mt-1.5 text-[11px] text-store-background-text/60">
            Due by <span className="font-medium text-store-foreground">{dueDateLabel}</span>.
          </p>
        </fieldset>
      )}
    </div>
  );
}
