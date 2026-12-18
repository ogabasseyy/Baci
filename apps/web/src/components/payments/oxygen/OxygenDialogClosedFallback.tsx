'use client';
import { checkoutStyles } from '@/components/storefront/shared/checkout-theme';
import { oxygenButtonClass } from './oxygen-checkout-styles';

export function OxygenDialogClosedFallback({
  onContinue,
  canExit,
  onChooseAnotherPaymentMethod,
}: {
  onContinue: () => void;
  canExit: boolean;
  onChooseAnotherPaymentMethod?: () => void;
}) {
  return (
    <div className="px-6 pb-6 space-y-3">
      <p className="text-sm text-gray-600">
        Oxygen selected. Continue your application to choose a payment plan.
      </p>
      <button type="button" className={oxygenButtonClass} onClick={onContinue}>
        Continue application
      </button>
      {canExit && onChooseAnotherPaymentMethod && (
        <button
          type="button"
          className={`min-h-11 w-full rounded-lg border px-4 py-2 text-sm font-semibold ${checkoutStyles.outlineButton}`}
          onClick={onChooseAnotherPaymentMethod}
        >
          Choose another payment method
        </button>
      )}
    </div>
  );
}
