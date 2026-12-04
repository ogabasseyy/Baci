'use client';

import {
  IMEI_SERVICE_TIERS,
  type ImeiDeviceCategory,
  type ImeiPaymentCurrency,
  type ImeiReport,
  type ImeiServiceTierDefinition,
  type ImeiServiceTierKey,
  isValidDeviceIdentifier,
  resolveImeiReportDevice,
} from '@baci/shared/imei';
import { useEffect, useRef, useState } from 'react';
import { useOptionalCustomerAuth } from '@/contexts/customer-auth-context';
import { captureClientEvent } from '@/lib/posthog/capture-client-event';
import { createImeiIdempotencyKey } from './imei-checker-idempotency-key';
import { performImeiCheck } from './imei-checker-request';
import type { ImeiRequestIdentity, ImeiResult } from './imei-checker-types';
import { useImeiPendingLookup } from './use-imei-pending-lookup';
import { imeiAccountScope } from './imei-account-scope';

export function useImeiCheckRequest(merchantSlug?: string) {
  const customerAuth = useOptionalCustomerAuth();
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [needsSignIn, setNeedsSignIn] = useState(false);
  const [needsWalletFunding, setNeedsWalletFunding] = useState(false);
  const [fundingCurrency, setFundingCurrency] =
    useState<ImeiPaymentCurrency>('NGN');
  const [result, setResult] = useState<ImeiResult | null>(null);
  const [resultLookupId, setResultLookupId] = useState<string | null>(null);
  // Snapshot of the tier that actually produced `result`, frozen at request
  // time — the picker's live `currentTier` can change (device/brand/tier
  // switches stay interactive while a check is in flight) before the
  // response arrives, and rendering against the live value would mislabel
  // a completed, paid-for result.
  const [resultTier, setResultTier] =
    useState<ImeiServiceTierDefinition | null>(null);
  const requestIdentityRef = useRef<
    (ImeiRequestIdentity & { currency: ImeiPaymentCurrency; scope: string }) | null
  >(null);
  const requestScope = imeiAccountScope(merchantSlug, customerAuth);
  const submitting = useRef(false);
  const [resultScope, setResultScope] = useState('');
  const activeScope = useRef(requestScope);
  useEffect(() => {
    activeScope.current = requestScope;
    setResult(null);
    setResultLookupId(null);
    setError(null);
  }, [requestScope]);
  const [resultDevice, setResultDevice] = useState<ImeiDeviceCategory | null>(
    null
  );
  const pendingLookup = useImeiPendingLookup({
    customerId: customerAuth?.customer?.id,
    userId: customerAuth?.user?.id,
    merchantSlug,
  });

  useEffect(() => {
    const terminal = pendingLookup.terminal;
    if (!terminal) return;

    requestIdentityRef.current = null;
    submitting.current = false;
    setIsLoading(false);
    if (terminal.kind === 'complete') {
      setError(null);
      setResultScope(requestScope);
      setResult(terminal.result);
      setResultLookupId(terminal.lookupId);
      setResultTier(IMEI_SERVICE_TIERS[terminal.tier]);
      const categories = IMEI_SERVICE_TIERS[terminal.tier].deviceCategories;
      // Old saved lookups have no device. Infer only an unambiguous tier;
      // an IMEI alone does not distinguish a phone from a cellular tablet.
      setResultDevice(
        terminal.device ?? (categories.length === 1 ? categories[0] : null)
      );
    } else {
      setError(terminal.error);
    }
    pendingLookup.clearTerminal();
  }, [pendingLookup, requestScope]);

  const runCheck = async (
    tier: ImeiServiceTierKey,
    imei: string,
    device: ImeiDeviceCategory,
    preserveResult = false,
    paymentCurrency: ImeiPaymentCurrency = 'NGN'
  ) => {
    if (submitting.current || pendingLookup.pending) return;
    const currentTier = IMEI_SERVICE_TIERS[tier];
    if (!isValidDeviceIdentifier(imei, currentTier.identifier)) return;
    const selectedTier = tier;
    const requestIdentity = requestIdentityRef.current;
    if (!merchantSlug) {
      setNeedsSignIn(false);
      setError('This storefront is unavailable. Refresh and try again.');
      setNeedsWalletFunding(false);
      return;
    }

    setNeedsSignIn(false);
    submitting.current = true;
    // Count valid form submissions, including retries and sign-in or payment failures.
    // This event measures submission activity, not unique paid lookups.
    // The source is filterable so report follow-ups can be excluded from primary attempts.
    captureClientEvent('imei_check_attempted', {
      merchant_slug: merchantSlug,
      service_tier: selectedTier,
      device_category: device,
      payment_currency: paymentCurrency,
      source: preserveResult ? 'blacklist_follow_up' : 'checker',
    });
    setIsLoading(true);
    setResultDevice(device);
    if (!preserveResult) setResult(null);
    setError(null);
    setNeedsWalletFunding(false);

    try {
      const normalizedImei = imei.trim();
      const existingIdentityMatches =
        requestIdentity?.scope === requestScope &&
        requestIdentity?.imei === normalizedImei &&
        requestIdentity.tier === selectedTier &&
        requestIdentity.currency === paymentCurrency;

      const idempotencyKey = existingIdentityMatches
        ? requestIdentity.key
        : createImeiIdempotencyKey();

      if (idempotencyKey !== requestIdentity?.key) {
        requestIdentityRef.current = {
          currency: paymentCurrency,
          imei: normalizedImei,
          tier: selectedTier,
          key: idempotencyKey,
          scope: requestScope,
        };
      }

      const outcome = await performImeiCheck(
        normalizedImei,
        selectedTier,
        currentTier.price,
        idempotencyKey,
        merchantSlug,
        device,
        paymentCurrency
      );

      if (activeScope.current !== requestScope) return;
      if (outcome.pending) {
        pendingLookup.start({
          lookupId: outcome.pending.lookupId,
          pollAfterMs: outcome.pending.pollAfterMs,
          tier: selectedTier,
          device,
        });
      } else if (outcome.error !== null) {
        setError(outcome.error);
      } else {
        setResultScope(requestScope);
        setResult(outcome.result);
        setResultLookupId(outcome.lookupId);
        // `currentTier` here is the value closed over at submit time, not the
        // hook's live value at response time — exactly the snapshot needed.
        setResultTier(currentTier);
      }
      setNeedsSignIn(outcome.needsSignIn);
      setNeedsWalletFunding(outcome.needsWalletFunding);
      setFundingCurrency(outcome.fundingCurrency);
      if (!outcome.keepRequestIdentity) {
        requestIdentityRef.current = null;
      }
    } catch {
      if (activeScope.current !== requestScope) return;
      // An uncertain outcome keeps its identity for an explicit safe retry.
      setError('Network error. Please check your connection and try again.');
      setNeedsWalletFunding(false);
      setNeedsSignIn(false);
    } finally {
      // The POST latch must release even when optional recovery work fails.
      submitting.current = false;
      setIsLoading(false);
    }
  };

  return {
    error,
    fundingCurrency,
    isLoading,
    needsSignIn,
    needsWalletFunding,
    pendingLookup,
    // Everything about a shown result belongs to the account that opened it.
    result: resultScope === requestScope ? result : null,
    resultDevice: resultScope === requestScope ? resultDevice : null,
    resultLookupId: resultScope === requestScope ? resultLookupId : null,
    resultTier: resultScope === requestScope ? resultTier : null,
    runCheck,
    openReport(report: ImeiReport, listedFor: string) {
      if (submitting.current || pendingLookup.pending) return;
      // Only a report listed for the account signed in right now (Muse).
      if (listedFor !== requestScope || activeScope.current !== requestScope)
        return;
      setResultScope(requestScope);
      setResult(report.result);
      setResultLookupId(report.lookupId);
      setResultTier(IMEI_SERVICE_TIERS[report.tier]);
      // Same fallback as the pending path: a legacy null-device report on a
      // single-category tier still belongs to that category.
      setResultDevice(resolveImeiReportDevice(report.tier, report.device));
      setError(null);
      setNeedsSignIn(false);
      setNeedsWalletFunding(false);
    },
    reset() {
      pendingLookup.clear();
      setResult(null);
      setResultLookupId(null);
      setResultTier(null);
      setError(null);
      setNeedsSignIn(false);
      setNeedsWalletFunding(false);
    },
  };
}
