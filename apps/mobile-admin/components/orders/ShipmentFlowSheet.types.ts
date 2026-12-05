import type { Order } from '@baci/shared';
import type { OrderGiglExternalWaybill } from '@/hooks/orders/useOrderGiglExternalWaybill';
import type {
  ShipmentCompletionMode,
  ShipmentFlowStep,
  ShipmentFulfillmentDetails,
} from '@/lib/order-shipment';
import type { ShipmentFlowGiglShipping } from './ShipmentFlowGiglMethod';

export interface ShipmentFlowSheetProps {
  recoveryOrder?: Order;
  canUseProvider: boolean;
  checkoutPaidShippingLabel?: string | null;
  /** Attach a waybill booked in GIG's own app; omitted when GIG is off. */
  externalWaybill?: OrderGiglExternalWaybill;
  fulfillmentDetails: ShipmentFulfillmentDetails;
  fulfillmentItemIndex: number;
  giglShipping?: ShipmentFlowGiglShipping;
  hasExistingFulfillment: boolean;
  isSubmitting: boolean;
  onClose: () => void;
  // Fires once the closed sheet's modal has gone, so a dialog can present.
  onDismissed?: () => void;
  // Fires once the sheet is on screen, so whatever opened it can close
  // underneath without the dimmed background flashing off in between.
  onPresented?: () => void;
  onContinueFromDetails: () => void | Promise<void>;
  onContinueFromMethod:
    | (() => void)
    | (() =>
        | 'review_checkout_quote'
        | undefined
        | Promise<'review_checkout_quote' | undefined>);
  onConfirmSelfFulfillment: () => void;
  onFulfillmentDetailsChange: (
    field: 'imei' | 'serialNumber',
    value: string
  ) => void;
  onModeChange: (mode: ShipmentCompletionMode) => void;
  onRiderPhoneChange: (value: string) => void;
  onSelectSavedRider: (phone: string) => void;
  onStepBack: () => void;
  onGoBackToStep?: (index: number) => void;
  orderNumber: string;
  providerLabel: string | null;
  requiresFulfillment: boolean;
  riderPhone: string;
  savedRiders: string[];
  selectedMode: ShipmentCompletionMode;
  step: ShipmentFlowStep;
  visible: boolean;
}
