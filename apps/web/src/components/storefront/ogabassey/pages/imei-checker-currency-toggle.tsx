'use client';

import type { ImeiPaymentCurrency } from '@baci/shared/imei';
import { useId } from 'react';

interface ImeiCheckerCurrencyToggleProps {
  onSelect: (currency: ImeiPaymentCurrency) => void;
  selected: ImeiPaymentCurrency;
}

const CURRENCY_OPTIONS: ReadonlyArray<{
  label: string;
  value: ImeiPaymentCurrency;
}> = [
  { label: 'NGN Wallet', value: 'NGN' },
  { label: 'Pay with Crypto (USDT)', value: 'USDT' },
];

export function ImeiCheckerCurrencyToggle({
  onSelect,
  selected,
}: ImeiCheckerCurrencyToggleProps) {
  const groupName = useId();

  return (
    <fieldset className="mb-4 flex items-center justify-center gap-2 border-0 p-0">
      <legend className="sr-only">Payment wallet currency</legend>
      {CURRENCY_OPTIONS.map((option) => {
        const isSelected = selected === option.value;
        return (
          <label
            className={`cursor-pointer rounded-full border px-4 py-1.5 text-xs font-bold transition-colors focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-[var(--store-primary)] ${
              isSelected
                ? 'border-[var(--store-primary)] bg-[var(--store-primary)] text-[var(--store-primary-text,#ffffff)]'
                : 'border-[var(--store-border,#e5e7eb)] bg-[var(--store-background,#ffffff)] text-store-foreground hover:border-[var(--store-primary)]'
            }`}
            key={option.value}
          >
            <input
              checked={isSelected}
              className="sr-only"
              name={groupName}
              onChange={() => onSelect(option.value)}
              type="radio"
              value={option.value}
            />
            {option.label}
          </label>
        );
      })}
    </fieldset>
  );
}
