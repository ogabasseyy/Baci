'use client';

import type { ImeiPaymentCurrency } from '@baci/shared/imei';
import type React from 'react';
import { useState } from 'react';
import { useMerchantSafe } from '@/hooks/use-merchant-client';
import { OgabasseyImeiEntry } from './imei-checker-entry';
import { OgabasseyImeiCheckerShell } from './imei-checker-shell';
import { ImeiReportHistory } from './imei-report-history';
import { OgabasseyImeiResults } from './imei-results';
import { useImeiCheckRequest } from './use-imei-check-request';
import { useImeiDeviceSuggestions } from './use-imei-device-suggestions';
import { useImeiTierSelection } from './use-imei-tier-selection';

interface OgabasseyImeiCheckerProps {
  /** Set when the parent already committed the IMEI LCP hero. */
  omitHero?: boolean;
  /** Set when the parent already owns the page chrome around this island. */
  omitShell?: boolean;
}

export const OgabasseyImeiChecker: React.FC<OgabasseyImeiCheckerProps> = ({
  omitHero = false,
  omitShell = false,
}) => {
  const merchant = useMerchantSafe()?.merchant;
  const merchantSlug = merchant?.slug;
  const {
    availabilityFailed,
    availabilityLoading,
    retryAvailability,
    usdtWalletEnabled,
    brand,
    canToggleServices,
    currentTier,
    device,
    displayedTierKeys,
    identifier,
    imei,
    selectedTier,
    showAllServices,
    onChangeImei,
    onClearImei,
    onSelectBrand,
    onSelectDevice,
    onSelectTier,
    onToggleServices,
  } = useImeiTierSelection();

  const {
    error,
    fundingCurrency,
    isLoading,
    needsSignIn,
    needsWalletFunding,
    pendingLookup,
    result,
    resultDevice,
    resultLookupId,
    resultTier,
    runCheck,
    reset,
    openReport,
  } = useImeiCheckRequest(merchantSlug);

  const {
    deviceQuery,
    selectedDeviceSuggestion,
    showSuggestions,
    suggestions,
    searchLoading,
    onQueryChange,
    onFocus,
    onSelectSuggestion,
  } = useImeiDeviceSuggestions(merchant?.id);
  const [paymentCurrency, setPaymentCurrency] =
    useState<ImeiPaymentCurrency>('NGN');
  const activePaymentCurrency: ImeiPaymentCurrency = usdtWalletEnabled
    ? paymentCurrency
    : 'NGN';


  const handleCheck = (event: React.FormEvent) => {
    event.preventDefault();
    if (!selectedTier || !displayedTierKeys.includes(selectedTier)) return;
    void runCheck(selectedTier, imei, device, false, activePaymentCurrency);
  };

  const body = (
    <>
      <ImeiReportHistory
        merchantSlug={merchantSlug}
        onOpen={openReport}
        disabled={isLoading || pendingLookup.pending !== null}
      />
      {!result && (
        <OgabasseyImeiEntry
          availabilityFailed={availabilityFailed}
          availabilityLoading={availabilityLoading}
          onRetryAvailability={retryAvailability}
          brand={brand}
          canToggleServices={canToggleServices}
          device={device}
          deviceQuery={deviceQuery}
          displayedTierKeys={displayedTierKeys}
          error={error}
          fundingCurrency={fundingCurrency}
          identifier={identifier}
          imei={imei}
          isLoading={isLoading}
          isPending={pendingLookup.pending !== null}
          needsSignIn={needsSignIn}
          needsWalletFunding={needsWalletFunding}
          omitHero={omitHero}
          onCheck={handleCheck}
          onDeviceQueryChange={onQueryChange}
          onDeviceSearchFocus={onFocus}
          onImeiChange={onChangeImei}
          onSelectBrand={onSelectBrand}
          onSelectDevice={onSelectDevice}
          onSelectDeviceSuggestion={onSelectSuggestion}
          onSelectTier={onSelectTier}
          onToggleServices={onToggleServices}
          paymentCurrency={activePaymentCurrency}
          onSelectPaymentCurrency={setPaymentCurrency}
          usdtWalletEnabled={usdtWalletEnabled}
          pendingPaused={pendingLookup.paused}
          pendingCanResume={pendingLookup.canResume}
          searchLoading={searchLoading}
          selectedDeviceSuggestion={selectedDeviceSuggestion}
          selectedTier={selectedTier}
          showAllServices={showAllServices}
          showSuggestions={showSuggestions}
          suggestions={suggestions}
        />
      )}

      <OgabasseyImeiResults
        currentTier={resultTier ?? currentTier}
        onReset={() => {
          reset();
          onClearImei();
        }}
        onCheckBlacklist={
          result && resultDevice === 'smartphone'
            ? () => {
                void runCheck(
                  'blacklist',
                  result.imei,
                  resultDevice,
                  true,
                  activePaymentCurrency
                );
              }
            : undefined
        }
        isChecking={isLoading || pendingLookup.pending !== null}
        pendingPaused={pendingLookup.paused}
        pendingCanResume={pendingLookup.canResume}
        checkError={error}
        fundingCurrency={fundingCurrency}
        paymentCurrency={activePaymentCurrency}
        needsSignIn={needsSignIn}
        needsWalletFunding={needsWalletFunding}
        lookupId={resultLookupId}
        result={result}
      />
    </>
  );

  return (
    <OgabasseyImeiCheckerShell omitShell={omitShell}>
      {body}
    </OgabasseyImeiCheckerShell>
  );
};
