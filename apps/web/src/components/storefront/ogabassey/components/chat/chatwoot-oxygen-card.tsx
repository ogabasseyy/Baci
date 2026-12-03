'use client';

import { ArrowLeft, LockKeyhole } from 'lucide-react';
import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { cleanupOxygenCompletedCheckout } from '@/components/payments/oxygen/oxygen-checkout-cleanup';
import { useCartSafe } from '@/hooks/cart';
import { useMerchantSafe } from '@/hooks/merchant';
import {
  type OxygenCustomerPrefill,
  oxygenCustomerPrefillSchema,
} from '@/schemas/oxygen-customer-prefill';
import { isOxygenSettledStatus } from '@/schemas/oxygen-checkout-order';

const OxygenApplicationDialog = lazy(() =>
  import('@/components/payments/oxygen/OxygenApplicationDialog').then(
    ({ OxygenApplicationDialog }) => ({ default: OxygenApplicationDialog })
  )
);

/** A first-party sibling of the Chatwoot frame. Secure form data stays with Baci. */
export function ChatwootOxygenCard({
  orderId,
  storeSlug,
  hostedOrigins,
  selfieOrigins,
  onCompleted,
  onCloseCard,
}: {
  orderId: string;
  storeSlug: string;
  hostedOrigins?: readonly string[];
  selfieOrigins?: readonly string[];
  onCompleted?: (order: { orderId: string; orderNumber?: string }) => void;
  onCloseCard?: () => void;
}) {
  const merchant = useMerchantSafe();
  const cart = useCartSafe();
  const merchantId = merchant?.merchant?.id;
  const [open, setOpen] = useState(true);
  const [contact, setContact] = useState<OxygenCustomerPrefill>();
  const [orderTotal, setOrderTotal] = useState<number>();
  const [orderNumber, setOrderNumber] = useState<string>();
  const [zeroDue, setZeroDue] = useState(false);
  const [completed, setCompleted] = useState(false);
  const [contactUnavailable, setContactUnavailable] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const completedRef = useRef(false);
  const cleanedUpRef = useRef(false);
  const [portalTarget, setPortalTarget] = useState<{
    holder: HTMLElement;
    widget: HTMLElement;
  } | null>(null);
  const back = useRef<HTMLButtonElement>(null);
  const resume = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const holder = document.getElementById('cw-widget-holder');
    const frame = document.getElementById('chatwoot_live_chat_widget');
    const widget = holder && frame && holder.contains(frame) ? frame : null;
    setPortalTarget(holder && widget ? { holder, widget } : null);
  }, []);

  const holder = portalTarget?.holder ?? null;
  const widget = portalTarget?.widget ?? null;

  useEffect(() => {
    if (!open || contact) return;
    const controller = new AbortController();
    const query = new URLSearchParams({ merchantSlug: storeSlug });
    async function loadContact() {
      try {
        const response = await fetch(
          `/api/storefront/account/orders/${encodeURIComponent(orderId)}?${query}`,
          { cache: 'no-store', signal: controller.signal }
        );
        if (!response.ok) throw new Error('Order contact unavailable');
        const { order } = await response.json();
        const names =
          typeof order?.customer_name === 'string'
            ? order.customer_name.trim().split(/\s+/)
            : [];
        const parsed = oxygenCustomerPrefillSchema.safeParse({
          first_name: names[0],
          last_name: names.slice(1).join(' '),
          email: order?.customer_email,
        });
        if (order?.id !== orderId || order.payment_method !== 'oxygen' ||
            !parsed.success || !parsed.data.email) {
          throw new Error('Order contact unavailable');
        }
        const number =
          typeof order?.order_number === 'string' && order.order_number.trim()
            ? order.order_number.trim()
            : undefined;
        const rawPayable =
          typeof order?.net_payable === 'number' &&
          Number.isFinite(order.net_payable)
            ? order.net_payable
            : null;
        if (rawPayable === null) {
          throw new Error('Order contact unavailable');
        }
        const isZeroDue =
          rawPayable <= 0 || isOxygenSettledStatus(order?.payment_status);
        if (!controller.signal.aborted) {
          setOrderNumber(number);
          if (isZeroDue) {
            setZeroDue(true);
            setOrderTotal(undefined);
          } else {
            setZeroDue(false);
            setOrderTotal(rawPayable);
            setContact(parsed.data);
          }
        }
      } catch {
        if (!controller.signal.aborted) setContactUnavailable(true);
      }
    }
    void loadContact();
    return () => controller.abort();
  }, [attempt, contact, open, orderId, storeSlug]);

  useEffect(() => {
    if (!widget || !open) return;
    const wasInert = widget.inert;
    widget.inert = true;
    back.current?.focus({ preventScroll: true });
    return () => {
      widget.inert = wasInert;
      resume.current?.focus({ preventScroll: true });
    };
  }, [open, widget]);

  const isCartHydrated = cart?.isHydrated ?? true;
  useEffect(() => {
    if (!completed || !merchantId || cleanedUpRef.current || !isCartHydrated) {
      return;
    }
    cleanedUpRef.current = true;
    void cleanupOxygenCompletedCheckout(orderId, merchantId, {
      merchantSlug: storeSlug,
      cart,
    });
  }, [cart, completed, isCartHydrated, merchantId, orderId, storeSlug]);

  if (!holder || !widget) return null;
  return createPortal(
    <>
      {open ? <section
        aria-label="Ekaette secure application"
        className="flex flex-col overflow-hidden rounded-t-2xl border-t border-border bg-background text-foreground shadow-2xl"
        style={{ position: 'absolute', inset: 'auto 0 0', width: '100%', height: '64%', zIndex: 10 }}
      >
        <div className="flex shrink-0 items-center justify-between gap-3 border-b border-border px-4 py-2">
          <button
            ref={back}
            type="button"
            aria-label="Back to conversation"
            className="flex min-h-9 items-center gap-1.5 rounded-lg px-2 text-xs font-medium text-foreground hover:bg-muted"
            onClick={() => setOpen(false)}
          >
            <ArrowLeft size={14} aria-hidden="true" />
            Hide card
          </button>
          <span className="flex items-center gap-1 text-xs font-medium text-muted-foreground">
            <LockKeyhole size={13} aria-hidden="true" />
            Secure card · hidden from chat
          </span>
        </div>
        <div style={{ position: 'relative', flex: '1 1 0', minHeight: 0 }}>
          {zeroDue ? (
            <div className="space-y-3 p-4">
              <p role="status">
                This order is already covered — no financing is required.
              </p>
              <button
                type="button"
                className="rounded-lg border border-border px-3 py-2 text-sm font-medium"
                onClick={() => (onCloseCard ? onCloseCard() : setOpen(false))}
              >
                Return to chat
              </button>
            </div>
          ) : contact ? (
            <Suspense fallback={<p role="status" className="p-4">Preparing your application…</p>}>
              <OxygenApplicationDialog
                embedded
                orderId={orderId}
                merchantSlug={storeSlug}
                prefill={contact}
                productAmount={orderTotal}
                hostedOrigins={hostedOrigins}
                selfieOrigins={selfieOrigins}
                onCompleted={() => {
                  if (completedRef.current) return;
                  completedRef.current = true;
                  setCompleted(true);
                  onCompleted?.({ orderId, orderNumber });
                }}
              />
            </Suspense>
          ) : contactUnavailable ? (
            <div className="p-4">
              <p role="status">I couldn’t load the details from your checkout.</p>
              <button type="button" onClick={() => {
                setContactUnavailable(false);
                setAttempt(value => value + 1);
              }}>
                Try again
              </button>
            </div>
          ) : (
            <p role="status" className="p-4">Preparing your application…</p>
          )}
        </div>
        {completed && onCloseCard && (
          <div className="shrink-0 border-t border-border px-4 py-2 text-right">
            <button
              type="button"
              className="rounded-lg border border-border px-3 py-1.5 text-xs font-semibold text-foreground hover:bg-muted"
              onClick={onCloseCard}
            >
              Done — return to chat
            </button>
          </div>
        )}
      </section> : (
        <button
          ref={resume}
          type="button"
          className="absolute right-3 top-16 z-10 rounded-full border border-border bg-background px-3 py-2 text-sm font-semibold text-foreground shadow-md"
          onClick={() => setOpen(true)}
        >
          Continue secure application
        </button>
      )}
    </>,
    holder
  );
}
