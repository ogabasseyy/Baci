'use client';

import * as Dialog from '@radix-ui/react-dialog';
import { Leaf, X } from 'lucide-react';
import { type FormEvent, useEffect, useId, useRef, useState } from 'react';
import { useCartSafe } from '@/hooks/cart';
import { useMerchantSafe } from '@/hooks/use-merchant-client';
import { subscribeSchema } from '@/schemas/newsletter';
import { TurnstileWidget } from '@/components/storefront/turnstile-widget';
import { useDeferredActivation } from './deferred-shell-feature';
import { NewsletterPopupStyles } from './newsletter-popup-styles';

const DISMISSAL_KEY = 'ogabassey-newsletter-dismissed';
const DISMISSAL_DURATION = 7 * 24 * 60 * 60 * 1000;
const PROMPT_DELAY = 4000;
const INVALID_EMAIL = 'Enter a valid email address.';
const OPEN_OVERLAY_SELECTOR =
  '[role="dialog"], [role="alertdialog"], [role="menu"], dialog[open], [data-chat-loading="true"], .ogabassey-navbar [aria-expanded="true"], button[aria-haspopup][aria-expanded="true"]';

function canShowPrompt() {
  const active = document.activeElement;
  if (
    document.hidden ||
    (window as Window & { $chatwoot?: { isOpen?: boolean } }).$chatwoot?.isOpen ||
    active?.matches('input, textarea, select, [contenteditable="true"]')
  ) {
    return false;
  }

  return !Array.from(document.querySelectorAll(OPEN_OVERLAY_SELECTOR)).some(
    (element) =>
      !element.closest('[hidden], [inert], [aria-hidden="true"]') &&
      getComputedStyle(element).display !== 'none' &&
      getComputedStyle(element).visibility !== 'hidden'
  );
}

export interface PopupSystemProps {
  /** True when the outer deferred shell was already activated by engagement. */
  initialEngaged?: boolean;
}

export function PopupSystem({ initialEngaged = false }: PopupSystemProps) {
  const merchantId = useMerchantSafe()?.merchant?.id;
  const hasEngaged = useDeferredActivation({
    timeoutMs: 0,
    activateOnIdle: false,
    activateImmediately: initialEngaged,
  });
  return hasEngaged && merchantId ? (
    <NewsletterPopup key={merchantId} merchantId={merchantId} />
  ) : null;
}

function NewsletterPopup({ merchantId }: { merchantId: string }) {
  const isCartOpen = useCartSafe()?.isCartOpen === true;
  const [open, setOpen] = useState(false);
  const hasPrompted = useRef(false);
  const [email, setEmail] = useState('');
  const [error, setError] = useState('');
  const [subscribed, setSubscribed] = useState(false);
  const [pending, setPending] = useState(false);
  const [turnstileToken, setTurnstileToken] = useState('');
  const [turnstileResetNonce, setTurnstileResetNonce] = useState(0);
  const submitting = useRef(false);
  const closeButton = useRef<HTMLButtonElement>(null);
  const doneButton = useRef<HTMLButtonElement>(null);
  const previousFocus = useRef<HTMLElement | null>(null);
  const emailId = useId();
  const errorId = useId();
  const subscribedKey = `ogabassey-newsletter-subscribed:${merchantId}`;

  useEffect(() => {
    // The chat lives in a cross-origin iframe. Its focused textarea is
    // invisible to document.activeElement, and Radix can intercept its taps.
    const yieldToChat = () => {
      previousFocus.current = null;
      setOpen(false);
    };
    window.addEventListener('chatwoot:opened', yieldToChat);
    return () => window.removeEventListener('chatwoot:opened', yieldToChat);
  }, []);

  useEffect(() => {
    if (isCartOpen || hasPrompted.current) return;

    try {
      const dismissedAt = localStorage.getItem(DISMISSAL_KEY);
      if (
        localStorage.getItem(subscribedKey) ||
        (dismissedAt &&
          Date.now() - Date.parse(dismissedAt) < DISMISSAL_DURATION)
      ) {
        return;
      }
    } catch {
      // The prompt remains usable when storage is unavailable.
    }

    let timer: number;
    function showWhenAvailable() {
      if (!canShowPrompt()) {
        timer = window.setTimeout(showWhenAvailable, PROMPT_DELAY);
        return;
      }
      const active = document.activeElement;
      previousFocus.current = active instanceof HTMLElement ? active : null;
      hasPrompted.current = true;
      setOpen(true);
    }
    timer = window.setTimeout(showWhenAvailable, PROMPT_DELAY);
    return () => window.clearTimeout(timer);
  }, [isCartOpen, subscribedKey]);

  useEffect(() => {
    if (subscribed) doneButton.current?.focus({ preventScroll: true });
  }, [subscribed]);

  function dismiss() {
    setOpen(false);
    if (subscribed) return;

    try {
      localStorage.setItem(DISMISSAL_KEY, new Date().toISOString());
    } catch {
      // Closing the prompt still works when storage is unavailable.
    }
  }

  async function subscribe(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting.current || subscribed) return;

    const validation = subscribeSchema.safeParse({
      email: email.trim(),
      merchantId,
      source: 'popup',
      ...(turnstileToken ? { turnstileToken } : {}),
    });
    if (!validation.success) {
      setError(INVALID_EMAIL);
      return;
    }

    submitting.current = true;
    setPending(true);
    setError('');
    try {
      const response = await fetch('/api/newsletter/subscribe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(validation.data),
      });
      const result: unknown = response.ok ? await response.json() : null;
      if (
        typeof result !== 'object' ||
        result === null ||
        !('success' in result) ||
        result.success !== true
      ) {
        throw new Error('Newsletter subscription failed');
      }

      setSubscribed(true);
      setEmail('');
      try {
        localStorage.setItem(subscribedKey, 'true');
      } catch {
        // A successful subscription does not depend on browser storage.
      }
    } catch {
      setError('We couldn’t subscribe you. Please try again.');
    } finally {
      submitting.current = false;
      setPending(false);
      setTurnstileResetNonce((prev) => prev + 1);
    }
  }

  return (
    <Dialog.Root
      open={open}
      onOpenChange={(nextOpen) => !nextOpen && dismiss()}
    >
      {open && <NewsletterPopupStyles />}
      <Dialog.Overlay className="ogabassey-newsletter-backdrop" />
      <Dialog.Content
        aria-modal="true"
        className="ogabassey-newsletter-card"
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          closeButton.current?.focus();
        }}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          if (previousFocus.current?.isConnected) {
            previousFocus.current.focus({ preventScroll: true });
          }
        }}
      >
        <Dialog.Close
          ref={closeButton}
          className="ogabassey-newsletter-close"
          aria-label="Close newsletter"
        >
          <X size={20} aria-hidden="true" />
        </Dialog.Close>
        <span className="ogabassey-newsletter-icon" aria-hidden="true">
          <Leaf size={19} />
        </span>
        <Dialog.Title className="ogabassey-newsletter-title">
          Join Ogabassey
        </Dialog.Title>
        <Dialog.Description className="ogabassey-newsletter-description">
          Get updates on new arrivals, offers and tech tips.
        </Dialog.Description>
        <div role="status" className="ogabassey-newsletter-status">
          {subscribed ? 'You’re subscribed.' : ''}
        </div>
        {!subscribed && (
          <form aria-busy={pending || undefined} onSubmit={subscribe}>
            <label htmlFor={emailId}>Email address</label>
            <input
              className="ogabassey-newsletter-email"
              type="email"
              id={emailId}
              name="email"
              autoComplete="email"
              placeholder="you@example.com"
              value={email}
              onChange={(event) => {
                setEmail(event.target.value);
                setError('');
              }}
              aria-invalid={error === INVALID_EMAIL || undefined}
              aria-describedby={error ? errorId : undefined}
              readOnly={pending}
              required
            />
            {error && (
              <p
                id={errorId}
                className="ogabassey-newsletter-error"
                role="alert"
              >
                {error}
              </p>
            )}
            <TurnstileWidget
              action="newsletter_subscribe"
              onTokenChange={setTurnstileToken}
              resetNonce={turnstileResetNonce}
              size="flexible"
            />
            <button
              className="ogabassey-newsletter-submit"
              type="submit"
              disabled={pending}
            >
              {pending ? 'Subscribing…' : 'Subscribe'}
            </button>
          </form>
        )}
        <Dialog.Close ref={doneButton} className="ogabassey-newsletter-dismiss">
          {subscribed ? 'Done' : 'Not now'}
        </Dialog.Close>
      </Dialog.Content>
    </Dialog.Root>
  );
}
