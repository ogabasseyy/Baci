import type { OrderGiglExternalWaybill } from '@/hooks/orders/useOrderGiglExternalWaybill';
import type {
  ShipmentCompletionMode,
  ShipmentFlowStep,
} from '@/lib/order-shipment';
import type { ShipmentFlowSheetProps } from './ShipmentFlowSheet.types';

interface PrimaryActionInput {
  detailStepCount: number;
  externalWaybill?: OrderGiglExternalWaybill;
  fulfillmentItemIndex: number;
  hasGiglQuote: boolean;
  needsSavedAddressConfirmation?: boolean;
  providerLabel: string | null;
  selectedMode: ShipmentCompletionMode;
  step: ShipmentFlowStep;
}

export function canAdvanceFromShipmentProgress(
  step: ShipmentFlowStep,
  selectedMode: ShipmentCompletionMode
): boolean {
  return (
    step === 'details' ||
    (step === 'method' && selectedMode === 'self_fulfillment')
  );
}

export function getShipmentFlowPrimaryActionLabel({
  detailStepCount,
  externalWaybill,
  fulfillmentItemIndex,
  hasGiglQuote,
  needsSavedAddressConfirmation,
  providerLabel,
  selectedMode,
  step,
}: PrimaryActionInput): string {
  if (step === 'details') {
    return fulfillmentItemIndex < detailStepCount - 1
      ? 'Save & Next Item'
      : 'Save & Continue';
  }
  if (step !== 'method') return 'Mark Shipped';
  if (selectedMode === 'self_fulfillment') return 'Continue to Rider';
  if (selectedMode === 'external_waybill') {
    return externalWaybill?.preview?.linkable
      ? 'Attach Waybill'
      : 'Check Waybill';
  }
  if (needsSavedAddressConfirmation) return 'Confirm delivery address';
  return `Book with ${providerLabel || (hasGiglQuote ? 'GIG Logistics' : 'Shipping Provider')}`;
}

export function isShipmentFlowPrimaryDisabled({
  canUseProvider,
  externalWaybill,
  giglShipping,
  isRecoveryBlocking,
  selectedMode,
  step,
}: Pick<
  ShipmentFlowSheetProps,
  | 'canUseProvider'
  | 'externalWaybill'
  | 'giglShipping'
  | 'selectedMode'
  | 'step'
> & { isRecoveryBlocking: boolean }): boolean {
  if (isRecoveryBlocking) return true;
  if (step !== 'method') return false;
  if (selectedMode === 'external_waybill') {
    const state = externalWaybill?.state;
    return (
      !externalWaybill ||
      state === 'checking' ||
      state === 'linking' ||
      (state === 'preview' && !externalWaybill.preview?.linkable)
    );
  }
  if (selectedMode !== 'provider') return false;
  if (!giglShipping) return !canUseProvider;
  if (giglShipping.isRefreshingSavedAddressQuote) return true;
  if (giglShipping.confirmSavedAddress) return giglShipping.state === 'loading';
  return (
    !giglShipping.wallet?.canBook ||
    giglShipping.state === 'loading' ||
    giglShipping.state === 'funding' ||
    giglShipping.state === 'funding_pending' ||
    giglShipping.state === 'polling'
  );
}
