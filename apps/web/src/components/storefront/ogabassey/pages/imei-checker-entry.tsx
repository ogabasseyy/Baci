'use client';

import {
  formatImeiUsdtPrice,
  getImeiTierPriceUsdt,
  type ImeiBrandFilter,
  type ImeiDeviceCategory,
  type ImeiIdentifierType,
  type ImeiPaymentCurrency,
  type ImeiServiceTierKey,
  isValidDeviceIdentifier,
} from '@baci/shared/imei';
import { Loader2, Sparkles } from 'lucide-react';
import type React from 'react';
import { useEffect, useId, useRef } from 'react';
import { ImeiCheckerBrandChips } from './imei-checker-brand-chips';
import { ImeiCheckerCurrencyToggle } from './imei-checker-currency-toggle';
import { ImeiCheckerDeviceSearch } from './imei-checker-device-search';
import { ImeiCheckerDeviceTabs } from './imei-checker-device-tabs';
import { ImeiCheckerError } from './imei-checker-error';
import { ImeiCheckerFindImei } from './imei-checker-find-imei';
import { ImeiCheckerHero } from './imei-checker-hero';
import { ImeiCheckerIdentifierInput } from './imei-checker-identifier-input';
import { ImeiCheckerPending } from './imei-checker-pending';
import { IMEI_CHECKER_PROOF_ITEMS } from './imei-checker-proof-items';
import { ImeiCheckerTierSelector } from './imei-checker-tier-selector';
import { getDisplayTier } from './imei-checker-tiers';
import type { ProductSuggestion } from './imei-checker-types';

interface OgabasseyImeiEntryProps {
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

export const OgabasseyImeiEntry = ({
  availabilityFailed = false,
  availabilityLoading = false,
  onRetryAvailability,
  brand,
  canToggleServices,
  device,
  deviceQuery,
  displayedTierKeys,
  error,
  fundingCurrency = 'NGN',
  identifier,
  imei,
  isLoading,
  isPending,
  needsSignIn = false,
  needsWalletFunding,
  omitHero = false,
  onCheck,
  onDeviceQueryChange,
  onDeviceSearchFocus,
  onImeiChange,
  onSelectBrand,
  onSelectDevice,
  onSelectDeviceSuggestion,
  onSelectTier,
  onToggleServices,
  paymentCurrency = 'NGN',
  onSelectPaymentCurrency,
  usdtWalletEnabled = false,
  pendingPaused,
  pendingCanResume = true,
  searchLoading,
  selectedDeviceSuggestion,
  selectedTier,
  showSuggestions,
  showAllServices,
  suggestions,
}: OgabasseyImeiEntryProps) => {
  const currentTier = getDisplayTier(selectedTier ?? 'full');
  const activePriceDisplay =
    paymentCurrency === 'USDT'
      ? formatImeiUsdtPrice(getImeiTierPriceUsdt(currentTier.price))
      : currentTier.priceDisplay;
  const canVerify =
    selectedTier !== null &&
    displayedTierKeys.includes(selectedTier) &&
    isValidDeviceIdentifier(imei, identifier);
  const devicePanelId = useId();
  const rootRef = useRef<HTMLDivElement>(null);

  // Give this step a focus landing point on mount — covers both the initial
  // page load and remounting after "Check Another Device" resets `result`
  // (see imei-results.tsx, which unmounts and drops focus in the process).
  useEffect(() => {
    rootRef.current?.focus({ preventScroll: true });
  }, []);

  return (
    <div
      className="imei-checker-entry outline-none"
      ref={rootRef}
      tabIndex={-1}
    >
      {omitHero ? null : <ImeiCheckerHero />}

      <div className="imei-checker-workspace">
        <div className="imei-checker-identifier-panel mx-auto max-w-2xl">
          <div className="imei-checker-panel-heading">
            <h2>{identifier === 'serial' ? 'Enter your serial number' : identifier === 'both' ? 'Enter your IMEI or serial number' : 'Enter your IMEI'}</h2>
            <p>Choose a check below. Review the price before you verify.</p>
          </div>
          <div className="rounded-3xl border border-gray-100 bg-white p-3 shadow-xl shadow-gray-200/50 md:p-4">
            <form
              className="flex flex-col gap-3 md:flex-row"
              onSubmit={onCheck}
            >
              <ImeiCheckerIdentifierInput
                identifier={identifier}
                onChange={onImeiChange}
                value={imei}
              />
              <button
                aria-label={
                  isLoading
                    ? 'Verifying'
                    : isPending
                      ? 'Checking device status'
                      : selectedTier
                        ? `Verify Now · ${activePriceDisplay}`
                        : 'Choose a check'
                }
                className="flex items-center justify-center gap-2 whitespace-nowrap rounded-2xl bg-[var(--store-primary)] px-8 py-4 text-base font-bold text-[var(--store-primary-text,#ffffff)] shadow-lg shadow-[var(--store-primary)]/20 transition-all hover:bg-[var(--store-primary)]/90 active:scale-95 disabled:cursor-not-allowed disabled:opacity-70"
                disabled={isLoading || isPending || !canVerify}
                type="submit"
              >
                {isLoading || isPending ? (
                  <Loader2 className="animate-spin" />
                ) : (
                  <>
                    {selectedTier
                      ? `Verify Now · ${activePriceDisplay}`
                      : 'Choose a check'}
                    <Sparkles size={18} />
                  </>
                )}
              </button>
            </form>
          </div>
          {isPending ? (
            <ImeiCheckerPending
              paused={pendingPaused}
              canResume={pendingCanResume}
            />
          ) : null}
          {error ? (
            <ImeiCheckerError
              error={error}
              needsSignIn={needsSignIn}
              needsWalletFunding={needsWalletFunding}
              paymentCurrency={fundingCurrency}
            />
          ) : null}
          <details className="imei-checker-find-help">
            <summary>Where do I find my {identifier === 'serial' ? 'serial number' : identifier === 'both' ? 'IMEI or serial number' : 'IMEI'}?</summary>
            <ImeiCheckerFindImei identifier={identifier} />
          </details>
        </div>
        <ImeiCheckerDeviceSearch
          deviceQuery={deviceQuery}
          onDeviceQueryChange={onDeviceQueryChange}
          onDeviceSearchFocus={onDeviceSearchFocus}
          onSelectDevice={onSelectDeviceSuggestion}
          searchLoading={searchLoading}
          selectedDevice={selectedDeviceSuggestion}
          showSuggestions={showSuggestions}
          suggestions={suggestions}
        />

        <div className="imei-checker-options mx-auto mb-8 max-w-4xl">
          <h2 className="mb-4 text-center text-sm font-medium text-gray-500">
            What are you checking?
          </h2>
          <ImeiCheckerDeviceTabs
            onSelect={onSelectDevice}
            selected={device}
            panelId={devicePanelId}
          />

          <div
            role="tabpanel"
            id={devicePanelId}
            aria-labelledby={`${devicePanelId}-${device}-tab`}
          >
            {device === 'smartphone' && (
              <div className="mt-4">
                <ImeiCheckerBrandChips
                  onSelectBrand={onSelectBrand}
                  selectedBrand={brand}
                />
              </div>
            )}

            <div className="mt-4">
              {displayedTierKeys.length === 0 || availabilityFailed ? (
                <div
                  role="status"
                  className="mb-4 text-center text-sm text-store-foreground"
                >
                  <p>
                    {displayedTierKeys.length === 0
                      ? availabilityLoading
                        ? 'Checking available services…'
                        : 'No checks are available for this selection.'
                      : 'Some services could not be checked.'}
                  </p>
                  {!availabilityLoading && onRetryAvailability ? (
                    <button
                      type="button"
                      className="min-h-11 underline"
                      onClick={onRetryAvailability}
                    >
                      Retry available checks
                    </button>
                  ) : null}
                </div>
              ) : null}
              {usdtWalletEnabled && onSelectPaymentCurrency ? (
                <ImeiCheckerCurrencyToggle
                  onSelect={onSelectPaymentCurrency}
                  selected={paymentCurrency}
                />
              ) : null}
              <ImeiCheckerTierSelector
                canToggleServices={canToggleServices}
                displayedTierKeys={displayedTierKeys}
                onSelectTier={onSelectTier}
                onToggleServices={onToggleServices}
                paymentCurrency={paymentCurrency}
                selectedTier={selectedTier}
                showAllServices={showAllServices}
              />
            </div>
          </div>
        </div>


      </div>

      <div className="imei-checker-proof mx-auto mt-16 max-w-4xl">
        <h2 className="mb-8 text-center text-xl font-bold text-gray-900">
          Why Smart Buyers Always Verify
        </h2>
        <div className="grid grid-cols-1 gap-6 md:grid-cols-3">
          {IMEI_CHECKER_PROOF_ITEMS.map(({ body, icon: Icon, title }) => (
            <div
              className="rounded-2xl border border-gray-100 bg-white p-6 shadow-sm"
              key={title}
            >
              <div className="mb-4 flex size-12 items-center justify-center rounded-xl bg-[var(--store-primary)]/5 text-store-primary">
                <Icon size={24} />
              </div>
              <h3 className="mb-2 font-bold text-gray-900">{title}</h3>
              <p className="text-sm text-gray-500">{body}</p>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};
