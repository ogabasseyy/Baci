'use client';

import { Clock, ShieldCheck, XCircle } from 'lucide-react';
import type { CreditDirectVerificationPhase } from '../hooks/use-credit-direct-verification';
import styles from './payment-handoff.module.css';

interface CreditDirectVerificationViewProps {
  phase: Exclude<CreditDirectVerificationPhase, 'idle' | 'confirmed'>;
  onKeepWaiting: () => void;
  onRetryPayment?: () => void;
  onReturnHome: () => void;
}

/**
 * Shown when a customer returns to the BNPL launcher after the Credit Direct
 * hosted popup flow. The SDK cannot report success across that navigation, so
 * this view reflects the server-verified order status instead of silently
 * relaunching checkout.
 */
export function CreditDirectVerificationView({
  phase,
  onKeepWaiting,
  onRetryPayment,
  onReturnHome,
}: CreditDirectVerificationViewProps) {
  if (phase === 'polling') {
    return (
      <div className={styles.screen}>
        <div className={styles.panel} role="status">
          <div aria-hidden="true" className={styles.progressIcon}>
            <div className="absolute inset-0 border-4 border-gray-100 rounded-full"></div>
            <div className="absolute inset-0 border-4 border-store-primary rounded-full border-t-transparent motion-safe:animate-spin"></div>
            <ShieldCheck
              aria-hidden="true"
              className="absolute inset-0 m-auto text-store-primary size-8"
            />
          </div>
          <h1 className={styles.title}>
            Confirming your payment
          </h1>
          <p className={styles.muted}>
            We&apos;re checking the status of your Credit Direct application…
          </p>
          <p className={styles.note}>
            Please do not close this window.
          </p>
        </div>
      </div>
    );
  }

  if (phase === 'cancelled') {
    return (
      <div className={styles.screen}>
        <div className={styles.panel}>
          <div className="size-16 bg-red-100 rounded-full flex items-center justify-center mx-auto mb-4">
            <XCircle aria-hidden="true" className="size-8 text-red-600" />
          </div>
          <h1 className={styles.title}>
            Order cancelled
          </h1>
          <p className={styles.description}>
            This order can no longer be paid. Please start a new checkout if
            you still want these items.
          </p>
          <button
            type="button"
            onClick={onReturnHome}
            className={styles.primary}
          >
            Return to Home
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className={styles.screen}>
      <div className={styles.panel}>
        <div className="size-16 bg-amber-100 rounded-full flex items-center justify-center mx-auto mb-4">
          <Clock aria-hidden="true" className="size-8 text-amber-600" />
        </div>
        <h1 className={styles.title}>
          Payment confirmation pending
        </h1>
        <p className={styles.description}>
          If you completed your Credit Direct application, your order will be
          confirmed automatically and you&apos;ll receive an email receipt —
          you will not be charged twice.
        </p>
        {onRetryPayment && (
          <p className={styles.description}>
            Only start a new attempt if you did <strong>not</strong> finish your
            previous application — a new attempt replaces the earlier one.
          </p>
        )}
        <button
          type="button"
          onClick={onKeepWaiting}
          className={styles.primary}
        >
          Keep checking
        </button>
        {onRetryPayment && (
          <button
            type="button"
            onClick={onRetryPayment}
            className={styles.secondary}
          >
            Start a new payment attempt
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
