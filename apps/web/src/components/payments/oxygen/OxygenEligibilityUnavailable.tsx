import { oxygenDifferentBankMessage } from '@baci/shared/oxygen';
import { checkoutStyles } from '@/components/storefront/shared/checkout-theme';

export function OxygenEligibilityUnavailable({
  differentBank,
  onChooseAnotherPaymentMethod,
}: {
  differentBank?: boolean;
  onChooseAnotherPaymentMethod?: () => void;
} = {}) {
  return (
    <div className="mx-auto grid max-w-md gap-3 py-8 text-center">
      <h3 className="text-xl font-bold text-gray-900">
        No installment plan is available right now
      </h3>
      <p className="text-sm leading-relaxed text-gray-500">
        {differentBank
          ? oxygenDifferentBankMessage
          : 'Your application is saved. You can close this window and choose another payment method at checkout.'}
      </p>
      {onChooseAnotherPaymentMethod && (
        <button
          type="button"
          className={`min-h-11 rounded-lg border px-4 py-2 text-sm font-semibold ${checkoutStyles.outlineButton}`}
          onClick={onChooseAnotherPaymentMethod}
        >
          Choose another payment method
        </button>
      )}
    </div>
  );
}
