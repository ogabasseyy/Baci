import { type Dispatch, type SetStateAction, useEffect, useRef } from 'react';
import type {
  FieldErrors,
  UseFormHandleSubmit,
  UseFormSetValue,
} from 'react-hook-form';
import { Alert, Keyboard } from 'react-native';
import type { CheckoutStep } from '@/components/checkout/CheckoutStepper';
import { humanizeCheckoutFieldName } from '@/components/checkout/checkout-form-field.helpers';
import { isProviderStationPickupQuote } from '@/components/checkout/checkout-station-pickup';
import type { MerchantPickupLocation } from '@/components/checkout/merchant-pickup-location';
import type { ShippingAddressInput } from '@/lib/validation';
import { trackCheckoutStep } from '@/services/analytics';
import { trackCheckoutProgress } from '@/services/checkout-progress';
import { trackCheckoutRoutePaymentInfo } from '@/services/tiktok-checkout-route-tracking';
import {
  type UseCheckoutSubmitParams,
  useCheckoutSubmit,
} from './use-checkout-submit';
import { useMobileOpenOxygenConflictDialog } from './use-mobile-open-oxygen-conflict-dialog';

interface UseCheckoutStepActionsParams
  extends Omit<
    UseCheckoutSubmitParams,
    'onShippingQuoteAccepted' | 'onShippingQuoteRejected'
  > {
  handleSubmit: UseFormHandleSubmit<ShippingAddressInput>;
  invalidateShippingQuote: () => void;
  isPrizeSimulation?: boolean;
  merchantPickupLocation?: MerchantPickupLocation;
  onPrizeSimulationComplete?: () => void;
  resetPaymentSelection: () => void;
  setIsContactCollapsed: Dispatch<SetStateAction<boolean>>;
  setIsDeliveryCollapsed: Dispatch<SetStateAction<boolean>>;
  setValue: UseFormSetValue<ShippingAddressInput>;
  step: CheckoutStep;
}

export function useCheckoutStepActions({
  handleSubmit,
  invalidateShippingQuote,
  isPrizeSimulation = false,
  merchantPickupLocation,
  onPrizeSimulationComplete,
  resetPaymentSelection,
  selectedPayment,
  setIsContactCollapsed,
  setIsDeliveryCollapsed,
  setStep,
  setValue,
  step,
  ...submitParams
}: UseCheckoutStepActionsParams) {
  const quoteRejectionStateRef = useRef<{
    contextKey: string;
    count: number;
  } | null>(null);
  const pendingAutoRequoteKeyRef = useRef<string | null>(null);
  const prevResolvedKeyRef = useRef<string | undefined>(undefined);
  const quoteRejectionContextKey = `${submitParams.currentShippingQuoteContextKey}::${submitParams.deliveryMethod}`;
  const oxygenConflict = useMobileOpenOxygenConflictDialog();
  const resetQuoteRejectionState = () => {
    quoteRejectionStateRef.current = null;
    pendingAutoRequoteKeyRef.current = null;
  };

  useEffect(
    () => () => {
      quoteRejectionStateRef.current = null;
      pendingAutoRequoteKeyRef.current = null;
    },
    []
  );

  useEffect(() => {
    const prevResolved = prevResolvedKeyRef.current;
    const nextResolved = submitParams.resolvedShippingQuoteContextKey;
    prevResolvedKeyRef.current = nextResolved;

    if (prevResolved === undefined || prevResolved === nextResolved) {
      return;
    }
    if (
      nextResolved &&
      nextResolved === submitParams.currentShippingQuoteContextKey
    ) {
      if (pendingAutoRequoteKeyRef.current === quoteRejectionContextKey) {
        pendingAutoRequoteKeyRef.current = null;
        return;
      }
      quoteRejectionStateRef.current = null;
      pendingAutoRequoteKeyRef.current = null;
    }
  }, [
    submitParams.resolvedShippingQuoteContextKey,
    submitParams.currentShippingQuoteContextKey,
    quoteRejectionContextKey,
  ]);

  const onCheckoutSubmit = useCheckoutSubmit({
    ...submitParams,
    clearCart: () => {
      resetQuoteRejectionState();
      return submitParams.clearCart();
    },
    onRedvaultOrder: submitParams.onRedvaultOrder
      ? (input) => {
          resetQuoteRejectionState();
          submitParams.onRedvaultOrder?.(input);
        }
      : undefined,
    onShippingQuoteAccepted: resetQuoteRejectionState,
    onShippingQuoteRejected: () => {
      const previous = quoteRejectionStateRef.current;
      const nextCount =
        previous && previous.contextKey === quoteRejectionContextKey
          ? previous.count + 1
          : 1;
      quoteRejectionStateRef.current = {
        contextKey: quoteRejectionContextKey,
        count: nextCount,
      };
      if (nextCount > 1) {
        pendingAutoRequoteKeyRef.current = null;
        return false;
      }
      pendingAutoRequoteKeyRef.current = quoteRejectionContextKey;
      setIsDeliveryCollapsed(false);
      setStep('address');
      invalidateShippingQuote();
      return true;
    },
    selectedPayment,
    setStep,
    promptOpenOxygenChoice: oxygenConflict.requestChoice,
  });
  const onAddressSubmit = (_data: ShippingAddressInput) => {
    if (!isPrizeSimulation) {
      trackCheckoutStep('shipping_info');
    }
    resetPaymentSelection();
    setStep(isPrizeSimulation ? 'review' : 'payment');
  };
  const handleAddressValidationError = (
    errors: FieldErrors<ShippingAddressInput>
  ) => {
    const hasContactErrors = Boolean(
      errors.firstName || errors.lastName || errors.phone || errors.email
    );
    if (hasContactErrors && !isPrizeSimulation)
      trackCheckoutProgress('contact_invalid');
    const hasDeliveryErrors = Boolean(
      errors.address || errors.city || errors.state
    );

    if (hasContactErrors) setIsContactCollapsed(false);
    if (hasDeliveryErrors) setIsDeliveryCollapsed(false);

    const failingFields = (
      Object.keys(errors) as Array<keyof ShippingAddressInput>
    ).filter((field) => Boolean(errors[field]));
    const firstField = failingFields[0];
    const message =
      firstField && errors[firstField]?.message
        ? errors[firstField]?.message
        : firstField
          ? `Please complete your ${humanizeCheckoutFieldName(firstField)} before continuing.`
          : hasDeliveryErrors
            ? 'Please complete your delivery address before continuing.'
            : 'Please complete your contact details before continuing.';

    Alert.alert('Incomplete Details', message, [{ text: 'OK' }]);
  };

  const handleContinue = () => {
    Keyboard.dismiss();

    if (step === 'address') {
      if (submitParams.deliveryMethod === 'pickup_station') {
        if (isProviderStationPickupQuote(submitParams.selectedQuote)) {
          // Keep the quoted receiver destination; station display/booking details
          // are separate. This also supplies the quoted city/state fallback when
          // the hidden street field was empty at quote time.
          const receiverAddress = submitParams.selectedQuote.receiverAddress;
          if (receiverAddress) {
            setValue('address', receiverAddress, { shouldValidate: true });
          }
        } else if (submitParams.requiresShippingQuote) {
          Alert.alert(
            'Shipping Required',
            'Please select an available GIGL pickup station before continuing.'
          );
          return;
        } else {
          if (!merchantPickupLocation) {
            Alert.alert(
              'Pickup Unavailable',
              'The merchant office address is not available right now. Choose a GIG Logistics centre or try again.'
            );
            return;
          }
          setValue('address', merchantPickupLocation.address, {
            shouldValidate: true,
          });
          setValue('city', merchantPickupLocation.city, {
            shouldValidate: true,
          });
          setValue('state', merchantPickupLocation.state, {
            shouldValidate: true,
          });
        }
      }
      handleSubmit(onAddressSubmit, handleAddressValidationError)();
      return;
    }

    if (step === 'payment') {
      if (!selectedPayment) {
        Alert.alert(
          'Select Payment Method',
          'Choose how you want to pay before continuing to review.'
        );
        return;
      }
      trackCheckoutStep('payment_method', {
        payment_method: selectedPayment,
      });
      void trackCheckoutRoutePaymentInfo(selectedPayment);
      setStep('review');
    }
  };

  const handlePlaceOrder = isPrizeSimulation
    ? () => {
        if (submitParams.isOrderInFlight.current || !onPrizeSimulationComplete)
          return;
        submitParams.isOrderInFlight.current = true;
        onPrizeSimulationComplete();
      }
    : handleSubmit(onCheckoutSubmit, () => {
        trackCheckoutProgress('order_submit_blocked', { reason: 'validation' });
        Alert.alert(
          'Incomplete Details',
          'Please fill in all required fields (Address, City, Phone) to place your order.',
          [{ text: 'OK' }]
        );
      });

  return {
    handleAddressValidationError,
    handleContinue,
    handlePlaceOrder: () => {
      if (!isPrizeSimulation) trackCheckoutProgress('order_submit_pressed');
      return handlePlaceOrder();
    },
    onAddressSubmit,
    oxygenConflict,
  };
}
