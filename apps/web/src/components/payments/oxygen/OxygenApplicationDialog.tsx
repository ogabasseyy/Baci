'use client';

import { X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import {
  type OxygenJourneyStage,
  trackOxygenJourney,
} from '@/lib/payments/oxygen/journey-events';
import type { OxygenCustomerPrefill } from '@/schemas/oxygen-customer-prefill';
import styles from './OxygenApplicationDialog.module.css';
import { OxygenHostedPayment } from './OxygenHostedPayment';
import { isOxygenSelfieUrl, OxygenHostedSelfie } from './OxygenHostedSelfie';
import {
  OxygenCheckoutCloseContext,
  OxygenHostedOriginsContext,
  OxygenOrderConfirmationContext,
  OxygenPaymentOpenContext,
  OxygenPaymentSurfaceContext,
  OxygenSelfieConfirmedContext,
  OxygenSelfieDismissedContext,
  OxygenSelfieOpenContext,
  OxygenSelfieRenewalContext,
  OxygenSelfieSurfaceContext,
} from './OxygenPaymentSurfaceContext';
import type { OxygenCheckoutProduct } from './OxygenProductSummary';
import { OxygenProviderFlow } from './OxygenProviderFlow';
import { oxygenButtonClass } from './oxygen-checkout-styles';
import { oxygenConversationPrompt } from './oxygen-conversation-prompt';
import type { OxygenSelfieRenewHandler } from './use-oxygen-selfie-renewal-bridge';

export function OxygenApplicationDialog({
  orderId,
  merchantSlug,
  prefill,
  productAmount,
  products,
  currency,
  selfieOrigins = [],
  hostedOrigins = [],
  embedded = false,
  onCompleted,
}: {
  orderId: string;
  merchantSlug?: string;
  productAmount?: number;
  products?: OxygenCheckoutProduct[];
  currency?: string;
  prefill?: OxygenCustomerPrefill;
  selfieOrigins?: readonly string[];
  hostedOrigins?: readonly string[];
  embedded?: boolean;
  onCompleted?: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const stage = useRef<OxygenJourneyStage>('loading');
  const [open, setOpen] = useState(true);
  const [chatStage, setChatStage] = useState<OxygenJourneyStage>('loading');
  const [paymentUrl, setPaymentUrl] = useState<string | null>(null);
  const [selfieDismissed, setSelfieDismissed] = useState(false);
  const [selfieUrl, setSelfieUrl] = useState<string | null>(null);
  const [selfieWorkflowId, setSelfieWorkflowId] = useState<string>();
  const [selfieConfirmed, setSelfieConfirmed] = useState<string | null>(null);
  const selfieRenew = useRef<OxygenSelfieRenewHandler | null>(null);
  const hostedOpen = Boolean(paymentUrl || selfieUrl);

  useEffect(() => {
    if (!open) return;
    if (embedded) return;
    dialog.current?.showModal();
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    trackOxygenJourney('opened', orderId, stage.current);
    const leave = () => trackOxygenJourney('page_left', orderId, stage.current);
    window.addEventListener('pagehide', leave);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener('pagehide', leave);
    };
  }, [embedded, open, orderId]);

  useEffect(() => {
    if (!hostedOpen) return;
    const previousFocus = document.activeElement;
    dialog.current
      ?.querySelector<HTMLButtonElement>(
        '[aria-label="Back to payment plan"], [aria-label="Back to application"]'
      )
      ?.focus();
    return () => {
      if (previousFocus instanceof HTMLElement && previousFocus.isConnected)
        previousFocus.focus({ preventScroll: true });
    };
  }, [hostedOpen]);

  function close() {
    dialog.current?.close();
  }

  return (
    <>
      {!open && (
        <div className="px-6 pb-6 space-y-3">
          <p className="text-sm text-gray-600">
            Oxygen selected. Continue your application to choose a payment plan.
          </p>
          <button
            type="button"
            className={oxygenButtonClass}
            onClick={() => setOpen(true)}
          >
            Continue application
          </button>
        </div>
      )}
      <dialog
        ref={dialog}
        open={embedded ? open : undefined}
        style={embedded ? { display: open ? 'flex' : 'none' } : undefined}
        aria-labelledby="oxygen-application-title"
        aria-describedby="oxygen-application-description"
        className={`${styles.dialog} bg-white ${selfieUrl ? styles.selfieDialog : paymentUrl ? styles.paymentDialog : ''} ${embedded ? `${styles.inlineDialog} absolute inset-0 m-0 size-full max-h-full max-w-none flex-col overflow-hidden border-0 p-0` : ''}`}
        onCancel={(event) => {
          event.preventDefault();
          if (selfieUrl) {
            setSelfieDismissed(true);
            setSelfieUrl(null);
          } else if (paymentUrl) setPaymentUrl(null);
          else close();
        }}
        onClose={() => {
          setOpen(false);
          setPaymentUrl(null);
          setSelfieUrl(null);
          trackOxygenJourney('closed', orderId, stage.current);
        }}
      >
        <header className="relative shrink-0" hidden={hostedOpen}>
          <h2 id="oxygen-application-title" className="sr-only">
            {selfieUrl
              ? 'Selfie verification'
              : paymentUrl
                ? 'Secure payment'
                : 'Your Oxygen application'}
          </h2>
          <p id="oxygen-application-description" className="sr-only">
            Review your details and choose a payment plan.
          </p>
          {!embedded && (
            <button
              type="button"
              aria-label="Close application"
              className={`${styles.close} absolute right-4 top-4 flex size-11 items-center justify-center rounded-full bg-gray-50 text-gray-500 hover:bg-gray-100 focus-visible:outline-2 focus-visible:outline-offset-2`}
              onClick={close}
            >
              <X aria-hidden="true" className="size-5" />
            </button>
          )}
        </header>
        {embedded &&
          !hostedOpen &&
          chatStage !== 'bank' &&
          chatStage !== 'income' && (
            <p
              role="status"
              className="mx-4 mt-4 rounded-2xl rounded-tl-sm bg-rose-50 px-4 py-3 text-sm leading-relaxed text-gray-900"
            >
              {oxygenConversationPrompt(chatStage)}
            </p>
          )}
        <OxygenSelfieSurfaceContext.Provider
          value={
            embedded && selfieOrigins.length === 0
              ? null
              : (url, workflowId) => {
                  if (isOxygenSelfieUrl(url, selfieOrigins)) {
                    setSelfieDismissed(false);
                    setSelfieWorkflowId(workflowId);
                    setSelfieUrl(url);
                  }
                }
          }
        >
          <OxygenSelfieDismissedContext.Provider value={selfieDismissed}>
            <OxygenSelfieOpenContext.Provider value={Boolean(selfieUrl)}>
              <OxygenSelfieRenewalContext.Provider
                value={
                  embedded && selfieOrigins.length === 0
                    ? null
                    : (handler) => {
                        selfieRenew.current = handler;
                        return () => {
                          if (selfieRenew.current === handler)
                            selfieRenew.current = null;
                        };
                      }
                }
              >
                <OxygenSelfieConfirmedContext.Provider value={selfieConfirmed}>
                  <OxygenCheckoutCloseContext.Provider value={close}>
                    <OxygenPaymentSurfaceContext.Provider
                      value={
                        embedded && hostedOrigins.length === 0
                          ? (url) => {
                              if (url && typeof window !== 'undefined')
                                window.location.assign(
                                  `/payments/oxygen/${encodeURIComponent(orderId)}`
                                );
                            }
                          : setPaymentUrl
                      }
                    >
                      <OxygenHostedOriginsContext.Provider
                        value={hostedOrigins}
                      >
                        <OxygenPaymentOpenContext.Provider value={!!paymentUrl}>
                          <div
                            className={styles.body}
                            hidden={hostedOpen}
                            style={
                              embedded
                                ? {
                                    minHeight: 0,
                                    overflowY: 'auto',
                                    padding: '0.75rem 1rem',
                                  }
                                : undefined
                            }
                          >
                            {onCompleted ? (
                              <OxygenOrderConfirmationContext.Provider
                                value={onCompleted}
                              >
                                <OxygenProviderFlow
                                  active={open && !selfieUrl}
                                  orderId={orderId}
                                  merchantSlug={merchantSlug}
                                  prefill={prefill}
                                  conversational={embedded}
                                  productAmount={productAmount}
                                  products={products}
                                  currency={currency}
                                  onProgress={(value) => {
                                    stage.current = value;
                                    if (embedded) setChatStage(value);
                                  }}
                                />
                              </OxygenOrderConfirmationContext.Provider>
                            ) : (
                              <OxygenProviderFlow
                                active={open && !selfieUrl}
                                orderId={orderId}
                                merchantSlug={merchantSlug}
                                prefill={prefill}
                                conversational={embedded}
                                productAmount={productAmount}
                                products={products}
                                currency={currency}
                                onProgress={(value) => {
                                  stage.current = value;
                                  if (embedded) setChatStage(value);
                                }}
                              />
                            )}
                          </div>
                        </OxygenPaymentOpenContext.Provider>
                      </OxygenHostedOriginsContext.Provider>
                    </OxygenPaymentSurfaceContext.Provider>
                  </OxygenCheckoutCloseContext.Provider>
                </OxygenSelfieConfirmedContext.Provider>
              </OxygenSelfieRenewalContext.Provider>
            </OxygenSelfieOpenContext.Provider>
          </OxygenSelfieDismissedContext.Provider>
        </OxygenSelfieSurfaceContext.Provider>
        {selfieUrl && (
          <OxygenHostedSelfie
            url={selfieUrl}
            selfieOrigins={selfieOrigins}
            workflowId={selfieWorkflowId}
            onConfirmed={() => {
              if (selfieWorkflowId) {
                setSelfieConfirmed(selfieWorkflowId);
                trackOxygenJourney('step_completed', orderId, 'selfie');
              }
              setSelfieUrl(null);
            }}
            onRenew={async (automatic, signal) => {
              if (!selfieRenew.current)
                throw new Error('Verification unavailable');
              return await selfieRenew.current(
                selfieUrl,
                selfieWorkflowId,
                automatic,
                signal
              );
            }}
            onClose={() => {
              setSelfieDismissed(true);
              setSelfieUrl(null);
            }}
          />
        )}
        {paymentUrl && (
          <OxygenHostedPayment
            url={paymentUrl}
            hostedOrigins={hostedOrigins}
            onClose={() => setPaymentUrl(null)}
          />
        )}
      </dialog>
    </>
  );
}
