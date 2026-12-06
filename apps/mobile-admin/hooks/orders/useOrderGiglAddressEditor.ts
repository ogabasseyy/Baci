import { useLayoutEffect, useRef, useState } from 'react';
import {
  applyAddressCountry,
  type OrderGiglSelectedCountry,
} from '@/lib/apply-address-country';
import { getOrderGiglAddressSaveError } from '@/lib/get-order-gigl-address-save-error';
import { getOrderGiglReceiverPin } from '@/lib/get-order-gigl-receiver-pin';
import { hasExplicitForeignCountry } from '@/lib/has-explicit-foreign-country';
import { isNigerianState } from '@/lib/is-nigerian-state';
import {
  applyAddressField,
  applySelectedPlace,
  type DraftEdit,
  type OrderGiglEditableField,
} from '@/lib/order-gigl-address-draft';
import {
  hasConflictingOrderGiglCountry,
  needsOrderGiglCountryConfirmation,
  ORDER_GIGL_COUNTRY_ERROR,
} from '@/lib/order-gigl-country-confirmation';
import type {
  OrderGiglMissingField,
  OrderGiglReceiver,
  OrderGiglSelectedPlace,
} from '@/lib/order-gigl-shipping';
import {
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
  const [countryUnconfirmed, setCountryUnconfirmed] = useState(false);
  const addressRef = useRef(addressDraft);
  const editingAddressRef = useRef(false);
  const countryUnconfirmedRef = useRef(false);
  const scopeRef = useRef({ orderId, preview });
  const initialAddressRef = useRef(initialAddress);
  const [missingFields, setMissingFields] = useState<OrderGiglMissingField[]>(
    []
  );
  const setUnconfirmedCountry = (value: boolean) => {
    countryUnconfirmedRef.current = value;
    setCountryUnconfirmed(value);
  };
  const hasForeignContext = () =>
    hasExplicitForeignCountry(initialAddressRef.current) ||
    hasExplicitForeignCountry(addressRef.current);
  const reset = () => {
    editingAddressRef.current = false;
    setUnconfirmedCountry(false);
    addressRef.current = toOrderGiglAddressDraft(initialAddressRef.current);
    setAddressDraft(addressRef.current);
  };
  const begin = () => {
    // The form is prefilled. Clear the old rate so booking stays disabled until review and save.
    editingAddressRef.current = true;
    invalidateQuote();
    setMissingFields(DELIVERY_FIELDS);
    if (needsOrderGiglCountryConfirmation(addressRef.current)) {
      setUnconfirmedCountry(true);
    }
  };
  const promptCountryConfirmation = () => {
    setUnconfirmedCountry(true);
    setMissingFields((previous) =>
      previous.length > 0 ? previous : DELIVERY_FIELDS
    );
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
  const updateAddressField = (field: OrderGiglEditableField, value: string) => {
    if (field === 'state') {
      const trimmedState = value.trim();
      const missingCountry =
        !addressRef.current.country?.trim() &&
        !addressRef.current.countryCode?.trim();
      if (trimmedState && !isNigerianState(trimmedState) && missingCountry) {
        setUnconfirmedCountry(true);
      } else if (
        isNigerianState(trimmedState) &&
        !hasForeignContext() &&
        !hasConflictingOrderGiglCountry(addressRef.current)
      ) {
        setUnconfirmedCountry(false);
      }
    }
    editDraft((draft) => applyAddressField(draft, field, value));
    if (field === 'address') exposeMissingLocalityFields();
  };
  const selectAddressCountry = (country: OrderGiglSelectedCountry) => {
    if (country.name.trim() || country.code?.trim()) {
      setUnconfirmedCountry(false);
    }
    editDraft((draft) => applyAddressCountry(draft, country));
  };
  const selectAddressPlace = (place: OrderGiglSelectedPlace) => {
    const missingCountry = !place.country?.trim() && !place.countryCode?.trim();
    const unconfirmed =
      hasConflictingOrderGiglCountry(place) ||
      (missingCountry &&
        (hasForeignContext() || !isNigerianState(place.state)));
    setUnconfirmedCountry(unconfirmed);
    editDraft((draft) => applySelectedPlace(draft, place));
    if (!unconfirmed && getOrderGiglReceiverPin(addressRef.current)) {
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
    initialAddress?.postalCode,
    initialAddress?.phone,
    initialAddress?.state,
    preview,
    orderId,
  ]);
  return {
    addressDraft,
    addressRef,
    begin,
    countryUnconfirmed,
    countryUnconfirmedRef,
    editingAddressRef,
    getCountryError: () =>
      needsOrderGiglCountryConfirmation(
        addressRef.current,
        countryUnconfirmedRef.current
      )
        ? ORDER_GIGL_COUNTRY_ERROR
        : null,
    getSaveError: () =>
      getOrderGiglAddressSaveError(
        addressRef.current,
        countryUnconfirmedRef.current
      ),
    missingFields,
    promptCountryConfirmation,
    reset,
    selectAddressCountry,
    selectAddressPlace,
    setMissingFields,
    updateAddressField,
  };
}
