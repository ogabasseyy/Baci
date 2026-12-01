'use client';

import {
  filterInvoiceBankSuggestions,
  formatReceiptBilledToName,
} from '@baci/shared';
import { Building2, X } from 'lucide-react';
import { useId, useState } from 'react';
import { Input } from '@/components/ui/input';

interface BillingCompanyInputProps {
  customerName?: string;
  id?: string;
  onChange: (value: string) => void;
  value: string;
}

export function BillingCompanyInput({
  customerName = '',
  id,
  onChange,
  value,
}: BillingCompanyInputProps) {
  const generatedId = useId();
  const inputId = id ?? generatedId;
  const listboxId = `${inputId}-suggestions`;
  const [isOpen, setIsOpen] = useState(false);

  const suggestions = isOpen ? filterInvoiceBankSuggestions(value, 6) : [];
  const billedToPreview = value.trim()
    ? formatReceiptBilledToName(customerName, value)
    : '';

  return (
    <div className="space-y-1.5">
      <div className="relative">
        <Building2
          aria-hidden="true"
          className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
        />
        <Input
          id={inputId}
          role="combobox"
          aria-autocomplete="list"
          aria-controls={listboxId}
          aria-expanded={suggestions.length > 0}
          autoComplete="off"
          maxLength={200}
          onBlur={() => setIsOpen(false)}
          onChange={(event) => {
            onChange(event.target.value);
            setIsOpen(true);
          }}
          onFocus={() => setIsOpen(true)}
          placeholder="Type bank or company name..."
          className="pl-9 pr-8"
          value={value}
        />
        {value.length > 0 ? (
          <button
            type="button"
            aria-label="Clear company or bank name"
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => onChange('')}
            className="absolute right-2.5 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
          >
            <X className="size-4" />
          </button>
        ) : null}

        {suggestions.length > 0 ? (
          <div
            id={listboxId}
            role="listbox"
            aria-label="Bank suggestions"
            className="absolute z-50 mt-1 max-h-52 w-full overflow-auto rounded-md border bg-popover p-1 text-popover-foreground shadow-md"
          >
            {suggestions.map((bankName) => (
              <button
                key={bankName}
                type="button"
                role="option"
                aria-selected={false}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => {
                  onChange(bankName);
                  setIsOpen(false);
                }}
                className="flex w-full items-center gap-2 rounded-sm px-2.5 py-1.5 text-left text-sm hover:bg-accent hover:text-accent-foreground"
              >
                <Building2
                  aria-hidden="true"
                  className="size-3.5 shrink-0 text-muted-foreground"
                />
                <span className="truncate">{bankName}</span>
              </button>
            ))}
          </div>
        ) : null}
      </div>

      {billedToPreview ? (
        <p className="text-xs text-muted-foreground">
          Invoice Billed To:{' '}
          <span className="font-medium text-foreground">{billedToPreview}</span>
        </p>
      ) : null}
    </div>
  );
}
