'use client';
import { checkoutStyles } from '@/components/storefront/shared/checkout-theme';

export function OxygenPaymentExitButton({
  onChooseAnotherPaymentMethod,
}: {
  onChooseAnotherPaymentMethod?: () => void;
}) {
  if (!onChooseAnotherPaymentMethod) return null;

  return (
    <button
      type="button"
      className={`min-h-11 w-full rounded-lg border px-4 py-2 text-sm font-semibold ${checkoutStyles.outlineButton}`}
      onClick={onChooseAnotherPaymentMethod}
    >
      Choose another payment method
    </button>
  );
}
