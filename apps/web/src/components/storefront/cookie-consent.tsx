'use client';

import { Cookie } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useId, useRef } from 'react';
import { ThemedButton } from '@/components/themed';
import { Button } from '@/components/ui/button';
import { useMerchantSafe } from '@/hooks/use-merchant-client';
import { asRoute } from '@/lib/routes';
import { cn } from '@/lib/utils';
import styles from './cookie-consent.module.css';
import { CookieConsentDetails } from './cookie-consent-details';
import { useCookieConsentController } from './use-cookie-consent-controller';

export { isCookieAllowed } from './is-cookie-allowed';
export { useCookieConsent } from './use-cookie-consent';

export function CookieConsent() {
  const controller = useCookieConsentController();

  return controller.isVisible ? <CookieConsentDialog {...controller} /> : null;
}

export function CookieConsentDialog({
  isClosing,
  showDetails,
  setShowDetails,
  hasStorageError,
  hasConsentConflict,
  preferences,
  setPreferences,
  acceptAll,
  acceptNecessary,
  savePreferences,
}: Omit<ReturnType<typeof useCookieConsentController>, 'isVisible'>) {
  const merchantContext = useMerchantSafe();
  const basePath = merchantContext?.basePath || '';

  const bannerRef = useRef<HTMLDivElement>(null);
  const customizeRef = useRef<HTMLButtonElement>(null);
  const closeDetailsRef = useRef<HTMLButtonElement>(null);
  const previousFocus = useRef<HTMLElement | null>(null);
  const restoreCustomize = useRef(false);
  const id = useId();

  useEffect(() => {
    if (showDetails) {
      closeDetailsRef.current?.focus({ preventScroll: true });
    } else if (restoreCustomize.current) {
      restoreCustomize.current = false;
      customizeRef.current?.focus({ preventScroll: true });
    }
  }, [showDetails]);

  useEffect(() => {
    if (!isClosing || !bannerRef.current?.contains(document.activeElement)) {
      return;
    }
    if (previousFocus.current?.isConnected) {
      previousFocus.current.focus({ preventScroll: true });
    }
  }, [isClosing]);

  function closeDetails() {
    restoreCustomize.current = true;
    setShowDetails(false);
  }

  return (
    <div
      ref={bannerRef}
      onFocus={(event) => {
        if (
          event.relatedTarget instanceof HTMLElement &&
          !event.currentTarget.contains(event.relatedTarget)
        ) {
          previousFocus.current = event.relatedTarget;
        }
      }}
      onKeyDown={(event) => {
        if (showDetails && event.key === 'Escape' && !event.defaultPrevented) {
          event.preventDefault();
          event.stopPropagation();
          closeDetails();
        }
      }}
      className={cn(
        styles.banner,
        isClosing
          ? 'animate-out fade-out duration-200'
          : 'animate-in fade-in duration-200',
        'will-change-opacity'
      )}
      style={{
        // Keep the delayed prompt out of document flow even before route CSS.
        position: 'fixed',
        bottom: '1rem',
        // Move above the late-mounted chat launcher without shifting the banner layout.
        translate: '0 calc(1rem - var(--storefront-consent-bottom, 1rem))',
        left: 'max(1rem, calc((100% - 52rem) / 2))',
        right: 'max(1rem, calc((100% - 52rem) / 2))',
        width: 'auto',
        // Below the cart drawer (z-60), above the mobile footer (z-40):
        // an open drawer must not be covered by the consent prompt.
        zIndex: 50,
        contain: 'layout style',
      }}
      data-storefront-cookie-consent
      data-consent-editing={showDetails || undefined}
      role="dialog"
      aria-label="Cookie consent"
      aria-describedby={`${id}-description`}
    >
      <div
        style={{
          background:
            'var(--store-background, hsl(var(--background, 0 0% 100%)))',
          color:
            'var(--store-background-text, hsl(var(--foreground, 240 10% 3.9%)))',
          border:
            '1px solid var(--store-border, hsl(var(--border, 240 5.9% 90%)))',
          borderRadius: '1rem',
          padding: '0.75rem 1rem',
        }}
        className={cn(
          styles.panel,
          'bg-background/95 backdrop-blur-xl border border-border/50 shadow-2xl rounded-2xl px-4 py-3',
          'transition-[opacity,transform] duration-300 ease-in-out'
        )}
      >
        {hasStorageError && (
          <p role="alert" className="mb-3 text-sm text-destructive">
            Unable to save your cookie preferences. Your saved choice has not
            changed. Please try again.
          </p>
        )}
        {hasConsentConflict && (
          <p role="alert" className="mb-3 text-sm text-destructive">
            Your cookie preferences changed in another tab. Review the latest
            settings before saving again.
          </p>
        )}
        {!showDetails ? (
          // Simple View - Horizontal Floating Bar
          <div className={styles.content}>
            <div className={styles.summary}>
              <div className="hidden sm:flex items-center justify-center size-8 rounded-full bg-primary/10 shrink-0">
                <Cookie className="size-4 text-primary" />
              </div>

              <div className="flex-1 min-w-0 space-y-0.5">
                <h3 className="font-semibold text-sm leading-tight">
                  We value your privacy
                </h3>
                <div className="flex flex-wrap items-baseline gap-x-1.5 text-xs text-muted-foreground leading-snug">
                  <p id={`${id}-description`}>
                    We use cookies to improve your experience.
                  </p>
                  <p>
                    Optional cookies are up to you.{' '}
                    <Link
                      href={asRoute(`${basePath}/privacy`)}
                      prefetch={false}
                      className="inline-flex min-h-6 items-center underline underline-offset-4 hover:text-foreground"
                    >
                      Read our policy
                    </Link>
                  </p>
                </div>
              </div>
            </div>

            <div className={styles.actions}>
              <Button
                ref={customizeRef}
                variant="ghost"
                size="sm"
                onClick={() => setShowDetails(true)}
                className="text-muted-foreground hover:text-foreground min-h-11"
                type="button"
              >
                Customize
              </Button>
              <Button
                variant="outline"
                size="sm"
                onClick={acceptNecessary}
                className="min-h-11"
              >
                Necessary Only
              </Button>
              <ThemedButton
                colorRole="primary"
                size="sm"
                onClick={acceptAll}
                className="min-h-11 px-6 shadow-sm"
              >
                Accept All
              </ThemedButton>
            </div>
          </div>
        ) : (
          <CookieConsentDetails
            closeDetailsRef={closeDetailsRef}
            id={id}
            onCloseDetails={closeDetails}
            onSavePreferences={savePreferences}
            preferences={preferences}
            setPreferences={setPreferences}
          />
        )}
      </div>
    </div>
  );
}
