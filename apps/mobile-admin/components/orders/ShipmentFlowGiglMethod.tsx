import { useEffect, useState } from 'react';
import { SHIPPING_PROVIDER_LABELS } from '@/constants/shipping-provider-labels';
import type { useOrderGiglShipping } from '@/hooks/orders/useOrderGiglShipping';
import { ShipmentFlowGiglPanel } from './ShipmentFlowGiglPanel';

export type ShipmentFlowGiglShipping = Omit<
  ReturnType<typeof useOrderGiglShipping>,
  'isEditingAddress'
> & {
  useSavedAddress?: () => void;
  canEditPreviewAddress?: boolean;
  showsSavedAddressPreview?: boolean;
  waitingForSavedAddress?: boolean;
  refreshSavedAddressQuote?: () => Promise<unknown>;
  isRefreshingSavedAddressQuote?: boolean;
  confirmSavedAddress?: () => Promise<unknown>;
};

interface Props {
  shipping: ShipmentFlowGiglShipping;
  selected: boolean;
  onSelect: () => boolean;
}

export function ShipmentFlowGiglMethod({
  shipping,
  selected,
  onSelect,
}: Props) {
  const [editOnSelection, setEditOnSelection] = useState(false);
  // The edit handler belongs to the selected shipment mode after it commits.
  const beginAddressEdit = shipping.beginAddressEdit;
  useEffect(() => {
    if (!selected || !editOnSelection) return;
    setEditOnSelection(false);
    beginAddressEdit?.();
  }, [selected, editOnSelection, beginAddressEdit]);
  const selectToEdit = () => {
    setEditOnSelection(onSelect());
  };
  const editAddress = selected
    ? beginAddressEdit
    : shipping.canEditPreviewAddress &&
        shipping.quote &&
        shipping.addressDraft.address
      ? selectToEdit
      : undefined;
  const manualAddressEdit = shipping.waitingForSavedAddress
    ? selected
      ? beginAddressEdit
      : shipping.canEditPreviewAddress
        ? selectToEdit
        : undefined
    : undefined;
  // Resume the existing charge through booking so the server handles repricing.
  // Both refresh paths record request failures in the shipping state.
  const refreshQuote = shipping.wallet?.boundChargeRecovery
    ? undefined
    : (shipping.refreshSavedAddressQuote ??
      (selected ? shipping.requestQuote : undefined));

  return (
    <ShipmentFlowGiglPanel
      addressDraft={shipping.addressDraft}
      error={shipping.error}
      fundingAccount={shipping.fundingAccount}
      missingFields={
        selected && shipping.state !== 'loading' ? shipping.missingFields : []
      }
      onAddressFieldChange={shipping.updateAddressField}
      onEditAddress={editAddress}
      onEnterAddressManually={manualAddressEdit}
      onRefreshQuote={refreshQuote ? () => void refreshQuote() : undefined}
      isRefreshingQuote={shipping.isRefreshingSavedAddressQuote}
      onFundWallet={() => void shipping.startFunding()}
      onPlaceSelect={shipping.selectAddressPlace}
      onRefreshFundingAccount={() => void shipping.refreshFundingAccount()}
      onModeChange={() => {
        onSelect();
      }}
      onRetryQuote={() => void shipping.saveAddressAndRequestQuote()}
      onTransferred={shipping.startTransferPoll}
      onUseSavedAddress={shipping.useSavedAddress}
      providerName={SHIPPING_PROVIDER_LABELS.GIGL}
      quote={shipping.quote}
      selected={selected}
      showsSavedAddressPreview={
        shipping.showsSavedAddressPreview || shipping.quoteIsPreview
      }
      state={shipping.state}
      wallet={shipping.wallet}
    />
  );
}
