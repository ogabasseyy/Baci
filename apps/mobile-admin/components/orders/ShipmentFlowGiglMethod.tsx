import { useEffect, useState } from 'react';
import { SHIPPING_PROVIDER_LABELS } from '@/constants/shipping-provider-labels';
import type { useOrderGiglShipping } from '@/hooks/orders/useOrderGiglShipping';
import type { OrderGiglSelectedCountry } from '@/lib/apply-address-country';
import { ShipmentFlowGiglPanel } from './ShipmentFlowGiglPanel';

export type ShipmentFlowGiglShipping = Omit<
  ReturnType<typeof useOrderGiglShipping>,
  'countryUnconfirmed' | 'isEditingAddress' | 'selectAddressCountry'
> & {
  useSavedAddress?: () => void;
  canEditPreviewAddress?: boolean;
  countryUnconfirmed?: boolean;
  isEditingAddress?: boolean;
  selectAddressCountry?: (country: OrderGiglSelectedCountry) => void;
  showsSavedAddressPreview?: boolean;
  waitingForSavedAddress?: boolean;
  refreshSavedAddressQuote?: () => Promise<unknown>;
  isRefreshingSavedAddressQuote?: boolean;
  confirmSavedAddress?: () => Promise<unknown>;
  isSavingAddress?: boolean;
};

interface Props {
  selectionDisabled?: boolean;
  shipping: ShipmentFlowGiglShipping;
  selected: boolean;
  onSelect: () => boolean;
}

export function ShipmentFlowGiglMethod({
  selectionDisabled = false,
  shipping,
  selected,
  onSelect,
}: Props) {
  const [editOnSelection, setEditOnSelection] = useState(false);
  const beginAddressEdit = shipping.beginAddressEdit;
  useEffect(() => {
    if (!editOnSelection) return;
    // Consume immediately with the same tap's selection update so a later,
    // unrelated mode switch never opens a stale pending address edit.
    setEditOnSelection(false);
    if (selected) beginAddressEdit?.();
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
  const isFundingInFlight =
    shipping.state === 'funding' ||
    shipping.state === 'funding_pending' ||
    shipping.state === 'polling';
  const canRefreshSelectedQuote =
    selected &&
    (shipping.state === 'ready' ||
      (shipping.state === 'loading' && Boolean(shipping.quote)));
  // Held wallet charges must not refresh or replace the bound quote, active
  // edits skip requestQuote until saved, and funding flows keep their status UI.
  const refreshQuote =
    shipping.wallet?.boundChargeRecovery ||
    shipping.isEditingAddress ||
    isFundingInFlight
      ? undefined
      : (shipping.refreshSavedAddressQuote ??
        (canRefreshSelectedQuote ? shipping.requestQuote : undefined));

  return (
    <ShipmentFlowGiglPanel
      addressDraft={shipping.addressDraft}
      countryUnconfirmed={shipping.countryUnconfirmed}
      error={shipping.error}
      fundingAccount={shipping.fundingAccount}
      missingFields={
        selected && (shipping.state !== 'loading' || shipping.isEditingAddress)
          ? shipping.missingFields
          : []
      }
      onAddressFieldChange={shipping.updateAddressField}
      onCountrySelect={shipping.selectAddressCountry}
      onEditAddress={selectionDisabled ? undefined : editAddress}
      onEnterAddressManually={selectionDisabled ? undefined : manualAddressEdit}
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
