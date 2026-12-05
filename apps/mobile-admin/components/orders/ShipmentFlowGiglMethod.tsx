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
  const beginAddressEdit = shipping.beginAddressEdit;
  useEffect(() => {
    if (!selected || !editOnSelection) return;
    setEditOnSelection(false);
    beginAddressEdit?.();
  }, [selected, editOnSelection, beginAddressEdit]);
  const editAddress = selected
    ? beginAddressEdit
    : shipping.canEditPreviewAddress &&
        shipping.quote &&
        shipping.addressDraft.address
      ? () => {
          setEditOnSelection(onSelect());
        }
      : undefined;
  const refreshQuote =
    shipping.refreshSavedAddressQuote ??
    (selected && !shipping.wallet?.boundChargeRecovery
      ? shipping.requestQuote
      : undefined);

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
      showsSavedAddressPreview={shipping.showsSavedAddressPreview}
      state={shipping.state}
      wallet={shipping.wallet}
    />
  );
}
