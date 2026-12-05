import { useRef, useState } from 'react';
import type { CountryCode } from 'react-native-country-picker-modal';
import { createEmptyNewCustomerDraft } from '@/components/orders/new-order.defaults';
import { DEFAULT_COUNTRY_CODE } from '@/components/orders/new-order.shared';
import type { SelectableCustomer } from '@/components/orders/new-order.types';

/**
 * Customer-draft state for the new order flow: the search box, the
 * in-progress "create new customer" form, and the duplicate-detection
 * result. Sibling to useNewOrderUiState/useNewOrderVatState.
 */
export function useNewOrderCustomerDraftState() {
  const [customerSearch, setCustomerSearch] = useState('');
  const [isCreatingCustomer, setIsCreatingCustomer] = useState(false);
  const [newCustomer, setNewCustomer] = useState(createEmptyNewCustomerDraft);
  const [selectedCountryCode, setSelectedCountryCode] =
    useState<CountryCode>(DEFAULT_COUNTRY_CODE);
  const [duplicateCustomer, setDuplicateCustomer] =
    useState<SelectableCustomer | null>(null);
  const [selection, setSelection] = useState({
    revision: 0,
    isLoadingAddress: false,
  });
  const latestSelection = useRef(selection);
  const trackCustomerSelection = (lookup?: Promise<void>) => {
    const next = {
      revision: latestSelection.current.revision + 1,
      isLoadingAddress: Boolean(lookup),
    };
    latestSelection.current = next;
    setSelection(next);
    const finishLookup = () => {
      if (latestSelection.current !== next) return;
      const completed = { ...next, isLoadingAddress: false };
      latestSelection.current = completed;
      setSelection(completed);
    };
    void lookup?.then(finishLookup, finishLookup);
  };

  return {
    // A tap can arrive before the render with the new customer has committed.
    canSubmitForCustomer: (sameAsCustomer: boolean) =>
      latestSelection.current === selection &&
      (!sameAsCustomer || !selection.isLoadingAddress),
    customerSearch,
    customerSelectionRevision: selection.revision,
    duplicateCustomer,
    isCreatingCustomer,
    isLoadingCustomerAddress: selection.isLoadingAddress,
    newCustomer,
    selectedCountryCode,
    setCustomerSearch,
    setDuplicateCustomer,
    setIsCreatingCustomer,
    setNewCustomer,
    setSelectedCountryCode,
    trackCustomerSelection,
  };
}
