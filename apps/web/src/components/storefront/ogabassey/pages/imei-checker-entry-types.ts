import type {
  ImeiBrandFilter,
  ImeiDeviceCategory,
  ImeiIdentifierType,
  ImeiPaymentCurrency,
  ImeiServiceTierKey,
} from '@baci/shared/imei';
import type React from 'react';
import type { ProductSuggestion } from './imei-checker-types';

export interface OgabasseyImeiEntryProps {
  brand: ImeiBrandFilter;
  canToggleServices: boolean;
  deviceQuery: string;
  device: ImeiDeviceCategory;
  displayedTierKeys: readonly ImeiServiceTierKey[];
  error: string | null;
  fundingCurrency?: ImeiPaymentCurrency;
  identifier: ImeiIdentifierType;
  imei: string;
  isLoading: boolean;
  isPending: boolean;
  needsSignIn?: boolean;
  needsWalletFunding: boolean;
  /** Set when the parent already committed the IMEI LCP hero. */
  omitHero?: boolean;
  onCheck: (event: React.FormEvent) => void;
  onDeviceQueryChange: (value: string) => void;
  onDeviceSearchFocus: () => void;
  onImeiChange: (value: string) => void;
  onSelectBrand: (brand: ImeiBrandFilter) => void;
  onSelectDevice: (device: ImeiDeviceCategory) => void;
  onSelectDeviceSuggestion: (device: ProductSuggestion) => void;
  onSelectTier: (tier: ImeiServiceTierKey) => void;
  onToggleServices: () => void;
  paymentCurrency?: ImeiPaymentCurrency;
  onSelectPaymentCurrency?: (currency: ImeiPaymentCurrency) => void;
  usdtWalletEnabled?: boolean;
  pendingPaused: boolean;
  pendingCanResume?: boolean;
  searchLoading: boolean;
  selectedDeviceSuggestion: ProductSuggestion | null;
  selectedTier: ImeiServiceTierKey | null;
  availabilityFailed?: boolean;
  availabilityLoading?: boolean;
  onRetryAvailability?: () => void;
  showAllServices: boolean;
  showSuggestions: boolean;
  suggestions: ProductSuggestion[];
}
