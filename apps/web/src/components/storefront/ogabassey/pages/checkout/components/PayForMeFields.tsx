'use client';

import {
  isValidOptionalPayerEmail,
  PAY_FOR_ME_MAX_NOTE_LENGTH,
  PAY_FOR_ME_MAX_PAYER_NAME_LENGTH,
} from '@baci/shared';

export interface PayForMeDetailsValue {
  name: string;
  contact: string;
  note: string;
}

interface PayForMeFieldsProps {
  details: PayForMeDetailsValue;
  onChange: (next: PayForMeDetailsValue) => void;
}

export function PayForMeFields({ details, onChange }: PayForMeFieldsProps) {
  const hasInvalidEmail =
    details.contact.trim().length > 0 &&
    !isValidOptionalPayerEmail(details.contact);

  return (
    <div className="space-y-3 rounded-xl border border-store-border bg-store-background p-3.5">
      <p className="text-xs leading-relaxed text-store-background-text/70">
        We&apos;ll create a secure payment link you can copy or share on
        WhatsApp. Whoever opens it can choose to{' '}
        <strong className="font-semibold text-store-background-text">
          Pay in Full
        </strong>{' '}
        or{' '}
        <strong className="font-semibold text-store-background-text">
          Pay in Installments
        </strong>{' '}
        — without seeing your private address.
      </p>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div className="space-y-1">
          <label
            htmlFor="pay-for-me-name"
            className="block text-xs font-semibold text-store-background-text"
          >
            Payer&apos;s Name{' '}
            <span className="font-normal text-store-background-text/50">
              (Optional)
            </span>
          </label>
          <input
            id="pay-for-me-name"
            name="payForMeName"
            type="text"
            maxLength={PAY_FOR_ME_MAX_PAYER_NAME_LENGTH}
            value={details.name}
            onChange={(e) => onChange({ ...details, name: e.target.value })}
            placeholder="e.g. Tunde"
            className="w-full rounded-lg border border-store-border bg-store-background px-3 py-2 text-sm text-store-background-text placeholder:text-store-background-text/40 focus:border-store-primary focus:outline-none focus:ring-2 focus:ring-store-primary/20"
          />
        </div>

        <div className="space-y-1">
          <label
            htmlFor="pay-for-me-contact"
            className="block text-xs font-semibold text-store-background-text"
          >
            Payer&apos;s Email{' '}
            <span className="font-normal text-store-background-text/50">
              (Optional)
            </span>
          </label>
          <input
            id="pay-for-me-contact"
            name="payForMeContact"
            type="email"
            value={details.contact}
            onChange={(e) => onChange({ ...details, contact: e.target.value })}
            placeholder="We'll also email them the link"
            aria-invalid={hasInvalidEmail}
            className="w-full rounded-lg border border-store-border bg-store-background px-3 py-2 text-sm text-store-background-text placeholder:text-store-background-text/40 focus:border-store-primary focus:outline-none focus:ring-2 focus:ring-store-primary/20"
          />
          {hasInvalidEmail && (
            <p role="alert" className="text-xs text-red-600">
              Enter a valid email address or leave this blank to share the link
              yourself.
            </p>
          )}
        </div>
      </div>

      <div className="space-y-1">
        <label
          htmlFor="pay-for-me-note"
          className="block text-xs font-semibold text-store-background-text"
        >
          Personal Note{' '}
          <span className="font-normal text-store-background-text/50">
            (Optional)
          </span>
        </label>
        <input
          id="pay-for-me-note"
          name="payForMeNote"
          type="text"
          maxLength={PAY_FOR_ME_MAX_NOTE_LENGTH}
          value={details.note}
          onChange={(e) => onChange({ ...details, note: e.target.value })}
          placeholder="e.g. Please help me settle this order!"
          className="w-full rounded-lg border border-store-border bg-store-background px-3 py-2 text-sm text-store-background-text placeholder:text-store-background-text/40 focus:border-store-primary focus:outline-none focus:ring-2 focus:ring-store-primary/20"
        />
      </div>
    </div>
  );
}
