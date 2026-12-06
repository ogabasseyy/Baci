import { useLayoutEffect, useRef, useState } from 'react';
import {
  applyAddressField,
  applySelectedPlace,
  type DraftEdit,
} from '@/lib/order-gigl-address-draft';
import { isNigerianState } from '@/lib/order-gigl-address-save-plan';
import type {
  OrderGiglMissingField,
  OrderGiglReceiver,
  OrderGiglSelectedPlace,
} from '@/lib/order-gigl-shipping';
import {
  getOrderGiglAddressSaveError,
  getOrderGiglReceiverPin,
  type OrderGiglInitialAddress,
  toOrderGiglAddressDraft,
} from '@/lib/order-gigl-shipping-state';

const DELIVERY_FIELDS: OrderGiglMissingField[] = [
  'address',
  'city',
  'state',
  'phone',
];

interface Props {
  initialAddress?: OrderGiglInitialAddress;
  orderId: string;
  preview: boolean;
  invalidateQuote: () => void;
}

export function useOrderGiglAddressEditor({
  initialAddress,
  orderId,
  preview,
  invalidateQuote,
}: Props) {
  const [addressDraft, setAddressDraft] = useState<Partial<OrderGiglReceiver>>(
    toOrderGiglAddressDraft(initialAddress)
  );
  const addressRef = useRef(addressDraft);
  const editingAddressRef = useRef(false);
  const countryUnconfirmedRef = useRef(false);
  const scopeRef = useRef({ orderId, preview });
  const initialAddressRef = useRef(initialAddress);
  const [missingFields, setMissingFields] = useState<OrderGiglMissingField[]>(
    []
  );
  const reset = () => {
    editingAddressRef.current = false;
    countryUnconfirmedRef.current = false;
    addressRef.current = toOrderGiglAddressDraft(initialAddressRef.current);
    setAddressDraft(addressRef.current);
  };
  const begin = () => {
    // The form is prefilled. Clear the old rate so booking stays disabled until review and save.
    editingAddressRef.current = true;
    invalidateQuote();
    setMissingFields(DELIVERY_FIELDS);
  };
  const editDraft = (edit: DraftEdit) => {
    editingAddressRef.current = true;
    addressRef.current = edit(addressRef.current);
    setAddressDraft(addressRef.current);
    invalidateQuote();
  };
  const exposeMissingLocalityFields = () => {
    const missingLocality = (['city', 'state'] as const).filter(
      (field) => !addressRef.current[field]?.trim()
    );
    if (missingLocality.length === 0) return;
    setMissingFields((previous) => [
      ...new Set([...previous, ...missingLocality]),
    ]);
  };
  const updateAddressField = (field: OrderGiglMissingField, value: string) => {
    if (field === 'state' && isNigerianState(value)) {
      countryUnconfirmedRef.current = false;
    }
    editDraft((draft) => applyAddressField(draft, field, value));
    if (field === 'address') exposeMissingLocalityFields();
  };
  const selectAddressPlace = (place: OrderGiglSelectedPlace) => {
    countryUnconfirmedRef.current =
      !place.country?.trim() &&
      !place.countryCode?.trim() &&
      !isNigerianState(place.state);
    editDraft((draft) => applySelectedPlace(draft, place));
    if (getOrderGiglReceiverPin(addressRef.current)) {
      setMissingFields((previous) =>
        previous.filter(
          (field) =>
            (field !== 'city' && field !== 'state') ||
            !addressRef.current[field]?.trim()
        )
      );
    }
    exposeMissingLocalityFields();
  };
  // biome-ignore lint/correctness/useExhaustiveDependencies: scalar address deps
  useLayoutEffect(() => {
    initialAddressRef.current = initialAddress;
    const scope = scopeRef.current;
    if (
      editingAddressRef.current &&
      scope.orderId === orderId &&
      scope.preview === preview
    )
      return;
    scopeRef.current = { orderId, preview };
    reset();
  }, [
    initialAddress?.address,
    initialAddress?.city,
    initialAddress?.country,
    initialAddress?.countryCode,
    initialAddress?.latitude,
    initialAddress?.longitude,
    initialAddress?.phone,
    initialAddress?.state,
    preview,
    orderId,
  ]);
  return {
    addressDraft,
    addressRef,
    begin,
    countryUnconfirmedRef,
    editingAddressRef,
    getSaveError: () =>
      getOrderGiglAddressSaveError(
        addressRef.current,
        countryUnconfirmedRef.current
      ),
    missingFields,
    reset,
    selectAddressPlace,
    setMissingFields,
    updateAddressField,
  };
}
