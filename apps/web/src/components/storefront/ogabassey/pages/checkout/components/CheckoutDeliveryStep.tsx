'use client';

import { ChevronRight } from 'lucide-react';
import type { ComponentProps } from 'react';
import { CheckoutStepSection } from './CheckoutStepSection';
import { checkoutDeliveryHint } from './checkout-delivery-hint';
import { DeliveryAddressFields } from './DeliveryAddressFields';
import { DeliveryOptions } from './DeliveryOptions';

interface CheckoutDeliveryStepProps {
  active: boolean;
  addressFields: ComponentProps<typeof DeliveryAddressFields>;
  completed: boolean;
  deliveryOptions: ComponentProps<typeof DeliveryOptions> | null;
  disabled: boolean;
  focusOnActivate: boolean;
  isDeliveryValid: boolean;
  onContinue: () => void;
  onOpen: () => void;
  summary: string;
}

export function CheckoutDeliveryStep({
  active,
  addressFields,
  completed,
  deliveryOptions,
  disabled,
  focusOnActivate,
  isDeliveryValid,
  onContinue,
  onOpen,
  summary,
}: CheckoutDeliveryStepProps) {
  return (
    <CheckoutStepSection
      active={active}
      completed={completed}
      disabled={disabled}
      focusOnActivate={focusOnActivate}
      id="checkout-delivery"
      number={2}
      onOpen={onOpen}
      summary={summary}
      title="Delivery Method"
    >
      <DeliveryAddressFields {...addressFields} />
      {deliveryOptions && (
        <DeliveryOptions
          {...deliveryOptions}
          door={{ ...deliveryOptions.door, active }}
        />
      )}
      <div className="pt-2">
        {!isDeliveryValid && (
          <p
            id="checkout-delivery-help"
            className="mb-3 text-sm text-store-background-text/75"
          >
            {checkoutDeliveryHint({
              deliveryMethod: deliveryOptions?.tabs.deliveryMethod,
              isLoadingQuotes: deliveryOptions?.door.isLoadingQuotes ?? false,
              isNewAddressMode: addressFields.isNewAddressMode,
              city: addressFields.newAddressCity,
              state: addressFields.newAddressState,
              addressReady: addressFields.addressReady,
              hasDeliveryOptions: Boolean(deliveryOptions),
            })}
          </p>
        )}
        <button
          className="w-full md:w-auto px-6 py-3 bg-store-primary text-white font-bold rounded-xl hover:bg-store-primary/90 transition-colors flex items-center justify-center gap-2 shadow-lg hover:shadow-store-primary/20 disabled:bg-gray-300 disabled:text-gray-500 disabled:cursor-not-allowed disabled:shadow-none"
          disabled={!isDeliveryValid}
          aria-describedby={
            !isDeliveryValid ? 'checkout-delivery-help' : undefined
          }
          onClick={onContinue}
          type="button"
        >
          Continue to Payment <ChevronRight size={18} />
        </button>
      </div>
    </CheckoutStepSection>
  );
}
