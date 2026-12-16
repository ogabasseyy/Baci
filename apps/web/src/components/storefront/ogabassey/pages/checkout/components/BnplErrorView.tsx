'use client';

import { AlertCircle } from 'lucide-react';
import { classifyCreditDirectInitFailureReason } from '../capture-credit-direct-init-failed';
import { isNativeBnplWebView } from '../is-native-bnpl-web-view';
import { notifyNativeBnplOpenExternalBrowser } from '../native-bnpl-bridge';
import styles from './payment-handoff.module.css';

interface BnplErrorViewProps {
  errorMessage: string | null;
  gateway?: string | null;
  orderId?: string | null;
  shouldLoadKlumpScript?: boolean;
  onTryAgain: () => void;
  onContinueInBrowser?: () => void;
  onReturnHome: () => void;
}

/**
 * Error recovery panel for the BNPL launcher, offering a 1-tap native
 * browser fallback when Credit Direct script loading fails inside a WebView.
 */
export function BnplErrorView({
  errorMessage,
  gateway,
  orderId,
  shouldLoadKlumpScript = false,
  onTryAgain,
  onContinueInBrowser,
  onReturnHome,
}: BnplErrorViewProps) {
  const failureReasonCode =
    typeof errorMessage === 'string'
      ? classifyCreditDirectInitFailureReason(errorMessage)
      : null;
  const canFallbackInNativeBrowser =
    Boolean(onContinueInBrowser) ||
    (gateway === 'credit_direct' &&
      Boolean(orderId) &&
      isNativeBnplWebView() &&
      (failureReasonCode === 'script_load_failed' ||
        failureReasonCode === 'script_load_timeout'));

  const handleContinueInBrowser =
    onContinueInBrowser ??
    (orderId
      ? () => notifyNativeBnplOpenExternalBrowser('credit_direct', orderId)
      : undefined);

  return (
    <div className={styles.screen}>
      {shouldLoadKlumpScript && (
        <div
          id="klump__checkout"
          className="hidden"
          aria-hidden="true"
          data-ph-block
        />
      )}
      <div className={styles.panel}>
        <div className={styles.errorIcon}>
          <AlertCircle aria-hidden="true" className="size-8" />
        </div>
        <h1 className={styles.title}>Something went wrong</h1>
        <p className={styles.description} role="alert">
          {errorMessage}
        </p>
        {canFallbackInNativeBrowser && handleContinueInBrowser && (
          <p className={styles.fallbackNote}>
            If your in-app browser could not load Credit Direct, continue in
            your device browser to complete checkout securely.
          </p>
        )}
        <button type="button" onClick={onTryAgain} className={styles.primary}>
          Try Again
        </button>
        {canFallbackInNativeBrowser && handleContinueInBrowser && (
          <button
            type="button"
            onClick={handleContinueInBrowser}
            className={styles.secondary}
          >
            Continue in Browser
          </button>
        )}
        <button
          type="button"
          onClick={onReturnHome}
          className={styles.secondary}
        >
          Return to Home
        </button>
      </div>
    </div>
  );
}
