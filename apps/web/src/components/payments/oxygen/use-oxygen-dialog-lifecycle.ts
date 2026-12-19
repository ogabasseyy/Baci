'use client';
import { type RefObject, useEffect, useRef } from 'react';
import { captureBnplPaymentStarted } from '@/components/storefront/ogabassey/pages/checkout/capture-bnpl-payment-started';
import {
  type OxygenJourneyStage,
  trackOxygenJourney,
} from '@/lib/payments/oxygen/journey-events';

export function useOxygenDialogLifecycle({
  dialog,
  embedded,
  open,
  hostedOpen,
  orderId,
  stage,
}: {
  dialog: RefObject<HTMLDialogElement | null>;
  embedded: boolean;
  open: boolean;
  hostedOpen: boolean;
  orderId: string;
  stage: RefObject<OxygenJourneyStage>;
}) {
  const startedOrder = useRef<string | null>(null);
  useEffect(() => {
    if (!open || embedded) return;
    dialog.current?.showModal();
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    trackOxygenJourney('opened', orderId, stage.current);
    // Reopening the same dialog continues the existing financing application.
    if (startedOrder.current !== orderId) {
      startedOrder.current = orderId;
      captureBnplPaymentStarted({ orderId, paymentMethod: 'oxygen' });
    }
    const leave = () => trackOxygenJourney('page_left', orderId, stage.current);
    window.addEventListener('pagehide', leave);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener('pagehide', leave);
    };
  }, [dialog, embedded, open, orderId, stage]);

  useEffect(() => {
    if (!hostedOpen) return;
    const previousFocus = document.activeElement;
    dialog.current
      ?.querySelector<HTMLButtonElement>(
        '[aria-label="Back to payment plan"], [aria-label="Back to application"]'
      )
      ?.focus();
    return () => {
      if (previousFocus instanceof HTMLElement && previousFocus.isConnected) {
        previousFocus.focus({ preventScroll: true });
      }
    };
  }, [dialog, hostedOpen]);
}
