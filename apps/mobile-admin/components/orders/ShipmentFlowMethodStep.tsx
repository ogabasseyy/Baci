import { Fragment, type ReactNode, useEffect, useState } from 'react';
import { View } from 'react-native';
import type { OrderGiglExternalWaybill } from '@/hooks/orders/useOrderGiglExternalWaybill';
import { useTheme } from '@/hooks/useTheme';
import type { ShipmentCompletionMode } from '@/lib/order-shipment';
import { ShipmentFlowGiglWaybillPanel } from './ShipmentFlowGiglWaybillPanel';
import { ShipmentOptionCard } from './ShipmentOptionCard';

interface ShipmentFlowMethodStepProps {
  canUseProvider: boolean;
  /** Formatted shipping price the customer paid with a saved checkout quote. */
  checkoutPaidShippingLabel?: string | null;
  /** "Already booked on GIG?" — omitted when the store cannot use GIG. */
  externalWaybill?: OrderGiglExternalWaybill;
  giglPanel?: ReactNode;
  onModeChange: (mode: ShipmentCompletionMode) => void;
  providerLabel: string | null;
  selectedMode: ShipmentCompletionMode;
}

export function ShipmentFlowMethodStep({
  canUseProvider,
  checkoutPaidShippingLabel,
  externalWaybill,
  giglPanel,
  onModeChange,
  providerLabel,
  selectedMode,
}: ShipmentFlowMethodStepProps) {
  const { colors } = useTheme();
  const [lastPrimaryMode, setLastPrimaryMode] = useState<
    Exclude<ShipmentCompletionMode, 'external_waybill'>
  >(selectedMode === 'provider' ? 'provider' : 'self_fulfillment');
  useEffect(() => {
    if (selectedMode !== 'external_waybill') setLastPrimaryMode(selectedMode);
  }, [selectedMode]);

  const providerDescription = providerLabel
    ? `This will book the shipment with ${providerLabel} using the saved shipping quote for this order.`
    : 'This will use the selected provider and saved shipping quote for this order.';
  // A fact only: booking can still ask for a new price (stale sender or price).
  const paidNote = checkoutPaidShippingLabel
    ? ` Customer paid ${checkoutPaidShippingLabel} for GIG delivery at checkout.`
    : '';

  const methods: Record<ShipmentCompletionMode, ReactNode> = {
    provider: giglPanel ?? (
      <ShipmentOptionCard
        colors={colors}
        description={
          !canUseProvider
            ? providerLabel
              ? `${providerLabel} was selected for checkout, but this order does not have a saved quote to book against anymore.`
              : 'No provider-backed shipping quote is currently saved on this order.'
            : `${providerDescription}${paidNote}`
        }
        disabled={!canUseProvider}
        icon="paper-plane-outline"
        onPress={() => onModeChange('provider')}
        selected={selectedMode === 'provider'}
        title={providerLabel ? `Use ${providerLabel}` : 'Use Selected Provider'}
      />
    ),
    external_waybill: externalWaybill ? (
      <ShipmentFlowGiglWaybillPanel
        externalWaybill={externalWaybill}
        onSelect={() => onModeChange('external_waybill')}
        selected={selectedMode === 'external_waybill'}
      />
    ) : null,
    self_fulfillment: (
      <ShipmentOptionCard
        colors={colors}
        description="Use your own dispatch rider"
        icon="bicycle-outline"
        onPress={() => onModeChange('self_fulfillment')}
        selected={selectedMode === 'self_fulfillment'}
        title="Self Fulfill"
      />
    ),
  };
  // The waybill editor opens below its own heading without moving the options.
  const first =
    selectedMode === 'external_waybill' ? lastPrimaryMode : selectedMode;
  const second = first === 'provider' ? 'self_fulfillment' : 'provider';
  const orderedModes = [first, second, 'external_waybill'] as const;
  return (
    <View accessibilityRole="radiogroup">
      {orderedModes.map((mode) => (
        <Fragment key={mode}>{methods[mode]}</Fragment>
      ))}
    </View>
  );
}
