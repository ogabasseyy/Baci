'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { fetchWithCsrf } from '@/lib/api-client';
import { rememberReceiptClaimAppDownloadToken } from '@/lib/import-notifications/receipt-claim-app-download-storage';
import type { ReceiptClaimPreview } from '@/lib/import-notifications/receipt-claim-preview';
import { asRoute } from '@/lib/routes';
import {
  joinBasePath,
  withReceiptClaimedSearchParam,
} from './receipt-claim-page-utils';

interface UseReceiptClaimRedemptionOptions {
  authLoading: boolean;
  basePath: string | undefined;
  documentLabel: string;
  error: string | null;
  isAuthenticated: boolean;
  merchantLoading: boolean;
  onEmailMismatch: () => void;
  onError: (message: string) => void;
  preview: ReceiptClaimPreview | null;
  token: string;
}

export function useReceiptClaimRedemption({
  authLoading,
  basePath,
  documentLabel,
  error,
  isAuthenticated,
  merchantLoading,
  onEmailMismatch,
  onError,
  preview,
  token,
}: UseReceiptClaimRedemptionOptions) {
  const router = useRouter();
  const [isRedeeming, setIsRedeeming] = useState(false);
  const [redeemedToken, setRedeemedToken] = useState<string | null>(null);
  const onEmailMismatchRef = useRef(onEmailMismatch);
  const onErrorRef = useRef(onError);
  onEmailMismatchRef.current = onEmailMismatch;
  onErrorRef.current = onError;
  const redemptionInFlightToken = useRef<string | null>(null);

  useEffect(() => {
    if (
      !token ||
      !preview ||
      preview.claimed ||
      error ||
      authLoading ||
      merchantLoading ||
      !isAuthenticated ||
      redemptionInFlightToken.current === token ||
      redeemedToken === token
    ) {
      return;
    }
    let cancelled = false;
    async function redeemClaim() {
      redemptionInFlightToken.current = token;
      setIsRedeeming(true);
      try {
        const response = await fetchWithCsrf(
          `/api/storefront/receipts/claims/${encodeURIComponent(token)}`,
          { method: 'POST' }
        );
        const data = (await response.json()) as {
          code?: string;
          error?: string;
          redirectPath?: string;
          success?: boolean;
        };
        if (cancelled) {
          return;
        }
        if (!response.ok || !data.success) {
          if (data.code === 'EMAIL_MISMATCH') {
            onEmailMismatchRef.current();
          }
          onErrorRef.current(data.error || `Unable to claim ${documentLabel}`);
          return;
        }
        setRedeemedToken(token);
        rememberReceiptClaimAppDownloadToken(token);
        router.push(
          asRoute(
            joinBasePath(
              basePath,
              withReceiptClaimedSearchParam(data.redirectPath || '/receipts')
            )
          )
        );
      } catch {
        if (!cancelled) {
          onErrorRef.current(`Unable to claim ${documentLabel}`);
        }
      } finally {
        if (redemptionInFlightToken.current === token) {
          redemptionInFlightToken.current = null;
        }
        if (!cancelled) {
          setIsRedeeming(false);
        }
      }
    }
    void redeemClaim();
    return () => {
      cancelled = true;
    };
  }, [
    authLoading,
    basePath,
    documentLabel,
    error,
    isAuthenticated,
    merchantLoading,
    preview,
    redeemedToken,
    router,
    token,
  ]);

  return { isRedeeming };
}
