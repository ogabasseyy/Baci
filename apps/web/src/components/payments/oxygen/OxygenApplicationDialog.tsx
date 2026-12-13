'use client';

import { X } from 'lucide-react';
import { useContext, useRef, useState } from 'react';
import {
  type OxygenJourneyStage,
  trackOxygenJourney,
} from '@/lib/payments/oxygen/journey-events';
import type { OxygenCustomerPrefill } from '@/schemas/oxygen-customer-prefill';
import styles from './OxygenApplicationDialog.module.css';
import { OxygenDialogClosedFallback } from './OxygenDialogClosedFallback';
import { OxygenHostedPayment } from './OxygenHostedPayment';
import { OxygenHostedSelfie } from './OxygenHostedSelfie';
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
import { oxygenConversationPrompt } from './oxygen-conversation-prompt';
import { resolveOxygenDialogSurfaces } from './oxygen-surface-policy';
import { useOxygenDialogExit } from './use-oxygen-dialog-exit';
import { useOxygenDialogLifecycle } from './use-oxygen-dialog-lifecycle';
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
  allowChooseAnotherPaymentMethod = false,
  onChooseAnotherPaymentMethod,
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
  allowChooseAnotherPaymentMethod?: boolean;
  onChooseAnotherPaymentMethod?: () => void;
}) {
  const {
    chooseAnotherPaymentMethod,
    canExitFromClosedFallback,
    setSnapshotExitAllowed,
  } = useOxygenDialogExit({
    orderId,
    merchantSlug,
    allowChooseAnotherPaymentMethod,
    onChooseAnotherPaymentMethod,
  });
  const dialog = useRef<HTMLDialogElement>(null);
  const stage = useRef<OxygenJourneyStage>('loading');
  const inheritedOnCompleted = useContext(OxygenOrderConfirmationContext);
  const resolvedOnCompleted = onCompleted ?? inheritedOnCompleted;
  const [open, setOpen] = useState(true);
  const [chatStage, setChatStage] = useState<OxygenJourneyStage>('loading');
  const [paymentUrl, setPaymentUrl] = useState<string | null>(null);
  const [selfieDismissed, setSelfieDismissed] = useState(false);
  const [selfieUrl, setSelfieUrl] = useState<string | null>(null);
  const [selfieWorkflowId, setSelfieWorkflowId] = useState<string>();
  const [selfieConfirmed, setSelfieConfirmed] = useState<string | null>(null);
  const [phoneHandoffAvailable, setPhoneHandoffAvailable] = useState(false);
  const selfieRenew = useRef<OxygenSelfieRenewHandler | null>(null);
  const hostedOpen = Boolean(paymentUrl || selfieUrl);
  const { openSelfie, registerSelfieRenewal, openPayment } =
    resolveOxygenDialogSurfaces({
      embedded,
      orderId,
      hostedOrigins,
      selfieOrigins,
      paymentUrl,
      setPaymentUrl,
      onOpenSelfie: (url, workflowId) => {
        setSelfieDismissed(false);
        setSelfieWorkflowId(workflowId);
        setSelfieUrl(url);
      },
      onRegisterSelfieRenewal: (handler) => {
        selfieRenew.current = handler;
        return () => {
          if (selfieRenew.current === handler) selfieRenew.current = null;
        };
      },
    });

  useOxygenDialogLifecycle({
    dialog,
    embedded,
    open,
    hostedOpen,
    orderId,
    stage,
  });

  function close() {
    dialog.current?.close();
  }

  return (
    <>
      {!open && (
        <OxygenDialogClosedFallback
          onContinue={() => setOpen(true)}
          canExit={canExitFromClosedFallback}
          onChooseAnotherPaymentMethod={chooseAnotherPaymentMethod}
        />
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
          setSelfieDismissed(false);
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
        <OxygenSelfieSurfaceContext.Provider value={openSelfie}>
          <OxygenSelfieDismissedContext.Provider value={selfieDismissed}>
            <OxygenSelfieOpenContext.Provider value={Boolean(selfieUrl)}>
              <OxygenSelfieRenewalContext.Provider
                value={registerSelfieRenewal}
              >
                <OxygenSelfieConfirmedContext.Provider value={selfieConfirmed}>
                  <OxygenCheckoutCloseContext.Provider value={close}>
                    <OxygenPaymentSurfaceContext.Provider value={openPayment}>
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
                            <OxygenOrderConfirmationContext.Provider
                              value={resolvedOnCompleted}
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
                                onChooseAnotherPaymentMethod={
                                  chooseAnotherPaymentMethod
                                }
                                onCanChooseAnotherPaymentMethodChange={
                                  setSnapshotExitAllowed
                                }
                                onPhoneHandoffAvailableChange={
                                  setPhoneHandoffAvailable
                                }
                                onProgress={(value) => {
                                  stage.current = value;
                                  if (embedded) setChatStage(value);
                                }}
                              />
                            </OxygenOrderConfirmationContext.Provider>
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
            phoneHandoffAvailable={phoneHandoffAvailable}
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
