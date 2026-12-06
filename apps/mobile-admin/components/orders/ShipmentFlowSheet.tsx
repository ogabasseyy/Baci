import { useEffect, useState } from 'react';
import { Pressable } from 'react-native';
import { AppKeyboardSheet } from '@/components/ui/AppKeyboardSheet';
import { useTheme } from '@/hooks/useTheme';
import { CheckoutShippingRecoveryPanel } from './CheckoutShippingRecoveryPanel';
import { ShipmentFlowFooter } from './ShipmentFlowFooter';
import { ShipmentFlowGiglMethod } from './ShipmentFlowGiglMethod';
import { ShipmentFlowHeader } from './ShipmentFlowHeader';
import { ShipmentFlowProgress } from './ShipmentFlowProgress';
import {
  canAdvanceFromShipmentProgress,
  getShipmentFlowPrimaryActionLabel,
  isShipmentFlowPrimaryDisabled,
} from './ShipmentFlowSheet.actions';
import { styles } from './ShipmentFlowSheet.styles';
import type { ShipmentFlowSheetProps } from './ShipmentFlowSheet.types';
import { ShipmentFlowSheetPresence } from './ShipmentFlowSheetPresence';
import {
  ShipmentFlowDetailsStep,
  ShipmentFlowMethodStep,
  ShipmentFlowRiderStep,
} from './ShipmentFlowSheetSections';
import { ShipmentIdentifierScanner } from './ShipmentIdentifierScanner';

const DETAILS_SNAP_POINTS = ['74%', '88%'];

export function ShipmentFlowSheet({
  recoveryOrder,
  canUseProvider,
  checkoutPaidShippingLabel,
  externalWaybill,
  fulfillmentDetails,
  fulfillmentItemIndex,
  giglShipping,
  hasExistingFulfillment,
  isSubmitting,
  onClose,
  onContinueFromDetails,
  onContinueFromMethod,
  onConfirmSelfFulfillment,
  onDismissed,
  onFulfillmentDetailsChange,
  onModeChange,
  onPresented,
  onRiderPhoneChange,
  onSelectSavedRider,
  onStepBack,
  onGoBackToStep,
  orderNumber,
  providerLabel,
  requiresFulfillment,
  riderPhone,
  savedRiders,
  selectedMode,
  step,
  visible,
}: ShipmentFlowSheetProps) {
  const { colors } = useTheme();
  const [recoveryRequiredOrderId, setRecoveryRequiredOrderId] =
    useState<string>();
  const recoveryRequired =
    !!recoveryOrder && recoveryRequiredOrderId === recoveryOrder.id;
  const [recoveryAttempt, setRecoveryAttempt] = useState(0);
  const [recoveryBlocking, setRecoveryBlocking] = useState(false);
  const isRecoveryBlocking =
    step === 'method' &&
    (recoveryRequired ? selectedMode === 'provider' : recoveryBlocking);
  const [recoveryBusy, setRecoveryBusy] = useState(false);
  const [confirmingSavedAddress, setConfirmingSavedAddress] = useState(false);
  const isBusy =
    isSubmitting ||
    recoveryBusy ||
    confirmingSavedAddress ||
    Boolean(giglShipping?.isConfirmingSavedAddress) ||
    (selectedMode === 'provider' &&
      Boolean(giglShipping?.confirmSavedAddress) &&
      giglShipping?.state === 'loading') ||
    externalWaybill?.state === 'checking' ||
    externalWaybill?.state === 'linking';
  const [activeScanField, setActiveScanField] = useState<
    'imei' | 'serialNumber' | null
  >(null);
  const detailStepCount = requiresFulfillment
    ? Math.max(fulfillmentDetails.items.length, 1)
    : 0;
  const detailSteps = Array.from({ length: detailStepCount }, (_, index) => ({
    id: `details-${index}`,
    label: detailStepCount > 1 ? `Item ${index + 1}` : 'Details',
  }));
  const steps = [
    ...detailSteps,
    { id: 'method', label: 'Shipping' },
    { id: 'rider', label: 'Dispatch' },
  ];
  const currentStepIndex =
    step === 'details'
      ? Math.min(fulfillmentItemIndex, Math.max(detailStepCount - 1, 0))
      : detailStepCount + Number(step === 'rider');
  const primaryActionLabel = getShipmentFlowPrimaryActionLabel({
    detailStepCount,
    externalWaybill,
    fulfillmentItemIndex,
    hasGiglQuote: Boolean(giglShipping?.quote),
    needsSavedAddressConfirmation: Boolean(giglShipping?.confirmSavedAddress),
    providerLabel,
    selectedMode,
    step,
  });
  useEffect(() => {
    if (!visible) {
      setActiveScanField(null);
    }
  }, [visible]);
  const handleRequestClose = () => {
    if (!isBusy) onClose();
  };
  const handleBack = () => {
    if (!isBusy) onStepBack();
  };
  const primaryDisabled = isShipmentFlowPrimaryDisabled({
    canUseProvider,
    externalWaybill,
    giglShipping,
    isRecoveryBlocking,
    selectedMode,
    step,
  });
  const handlePrimaryAction = async () => {
    if (isBusy || primaryDisabled) return;
    if (step === 'details') return onContinueFromDetails();
    if (step === 'rider') return onConfirmSelfFulfillment();
    if (selectedMode === 'external_waybill') {
      if (!externalWaybill) return;
      return externalWaybill.preview?.linkable
        ? externalWaybill.link()
        : externalWaybill.check();
    }
    // Saved-address confirmation only saves the destination and requests a
    // fresh bound quote; booking still runs ensureFreshQuoteForConfirmation()
    // on the next press of the primary button.
    if (selectedMode === 'provider' && giglShipping?.confirmSavedAddress) {
      setConfirmingSavedAddress(true);
      try {
        await giglShipping.confirmSavedAddress();
      } finally {
        setConfirmingSavedAddress(false);
      }
      return;
    }
    if (
      selectedMode === 'provider' &&
      giglShipping &&
      !(await giglShipping.ensureFreshQuoteForConfirmation())
    ) {
      return;
    }
    const outcome = await onContinueFromMethod();
    if (outcome === 'review_checkout_quote' && recoveryOrder) {
      setRecoveryAttempt((attempt) => attempt + 1);
      setRecoveryRequiredOrderId(recoveryOrder.id);
    }
  };
  const header = (
    <>
      <ShipmentFlowHeader
        colors={colors}
        isSubmitting={isBusy}
        onClose={handleRequestClose}
        orderNumber={orderNumber}
        step={step}
      />
      <ShipmentFlowProgress
        colors={colors}
        currentStepIndex={currentStepIndex}
        onBackToStep={isBusy ? undefined : onGoBackToStep}
        onNextStep={
          !isBusy &&
          !isRecoveryBlocking &&
          canAdvanceFromShipmentProgress(step, selectedMode)
            ? handlePrimaryAction
            : undefined
        }
        steps={steps}
      />
    </>
  );
  const renderFooter = (showBack: boolean) => (
    <ShipmentFlowFooter
      colors={colors}
      isSubmitting={isBusy}
      isPrimaryDisabled={primaryDisabled}
      onBack={handleBack}
      onPrimaryAction={() => void handlePrimaryAction()}
      primaryActionLabel={primaryActionLabel}
      selectedMode={selectedMode}
      showBack={showBack}
      step={step}
    />
  );
  const footer = renderFooter(currentStepIndex > 0);
  return (
    <ShipmentFlowSheetPresence
      accessory={
        <ShipmentIdentifierScanner
          colors={colors}
          field={activeScanField ?? 'imei'}
          onClose={() => setActiveScanField(null)}
          onScanned={(value) => {
            if (activeScanField)
              onFulfillmentDetailsChange(activeScanField, value);
            setActiveScanField(null);
          }}
          visible={activeScanField !== null}
        />
      }
      onDismissed={onDismissed}
      onRequestClose={handleRequestClose}
      onShow={onPresented}
      visible={visible}
    >
      <AppKeyboardSheet
        fitContent={step === 'method'}
        footer={footer}
        header={header}
        keyboardFooter={step === 'details' ? renderFooter(false) : undefined}
        snapPoints={step === 'details' ? DETAILS_SNAP_POINTS : undefined}
        backdrop={
          <Pressable
            accessibilityLabel="Cancel shipment flow"
            accessibilityRole="button"
            accessibilityState={{ disabled: isBusy }}
            disabled={isBusy}
            onPress={handleRequestClose}
            style={styles.dismissRegion}
          />
        }
      >
        {step === 'details' ? (
          <ShipmentFlowDetailsStep
            fulfillmentDetails={fulfillmentDetails}
            fulfillmentItemIndex={fulfillmentItemIndex}
            hasExistingFulfillment={hasExistingFulfillment}
            isSubmitting={isBusy}
            onKeyboardSubmit={handlePrimaryAction}
            onFulfillmentDetailsChange={onFulfillmentDetailsChange}
            onScanIdentifier={setActiveScanField}
          />
        ) : null}
        {step === 'method' ? (
          <ShipmentFlowMethodStep
            canUseProvider={canUseProvider}
            checkoutPaidShippingLabel={checkoutPaidShippingLabel}
            externalWaybill={externalWaybill}
            giglPanel={
              !giglShipping ? undefined : (
                <ShipmentFlowGiglMethod
                  shipping={giglShipping}
                  selected={selectedMode === 'provider'}
                  selectionDisabled={isBusy}
                  onSelect={() => {
                    if (isBusy) return false;
                    onModeChange('provider');
                    return true;
                  }}
                />
              )
            }
            onModeChange={(mode) => {
              if (!isBusy) onModeChange(mode);
            }}
            providerLabel={providerLabel}
            selectedMode={selectedMode}
          />
        ) : null}
        {step === 'method' &&
        !isSubmitting &&
        recoveryOrder &&
        (!recoveryRequired || selectedMode === 'provider') ? (
          <CheckoutShippingRecoveryPanel
            key={`${recoveryOrder.id}:${recoveryAttempt}`}
            order={recoveryOrder}
            required={recoveryRequired}
            onConfirmed={() => setRecoveryRequiredOrderId(undefined)}
            onBlockingChange={setRecoveryBlocking}
            onBusyChange={setRecoveryBusy}
          />
        ) : null}
        {step === 'rider' ? (
          <ShipmentFlowRiderStep
            onRiderPhoneChange={onRiderPhoneChange}
            onSelectSavedRider={onSelectSavedRider}
            riderPhone={riderPhone}
            savedRiders={savedRiders}
          />
        ) : null}
      </AppKeyboardSheet>
    </ShipmentFlowSheetPresence>
  );
}
