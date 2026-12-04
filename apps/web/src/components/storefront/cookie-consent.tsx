'use client';

import { Cookie, Settings2, Shield, X } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useId, useRef } from 'react';
import { ThemedButton } from '@/components/themed';
import { Button } from '@/components/ui/button';
import { useMerchantSafe } from '@/hooks/use-merchant-client';
import { asRoute } from '@/lib/routes';
import { cn } from '@/lib/utils';
import styles from './cookie-consent.module.css';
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
        left: 'max(1rem, calc((100% - 64rem) / 2))',
        right: 'max(1rem, calc((100% - 64rem) / 2))',
        width: 'auto',
        // Below the cart drawer (z-60), above the mobile footer (z-40):
        // an open drawer must not be covered by the consent prompt.
        zIndex: 50,
        contain: 'layout style',
      }}
      data-storefront-cookie-consent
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
          padding: '1rem',
        }}
        className={cn(
          styles.panel,
          'bg-background/95 backdrop-blur-xl border border-border/50 shadow-2xl rounded-2xl p-4',
          'transition-[opacity,transform] duration-300 ease-in-out'
        )}
      >
        {hasStorageError && (
          <p role="alert" className="mb-3 text-sm text-destructive">
            Unable to save your cookie preferences. Please try again. Optional
            tracking remains disabled.
          </p>
        )}
        {!showDetails ? (
          // Simple View - Horizontal Floating Bar
          <div className={styles.content}>
            <div className={styles.summary}>
              <div className="hidden sm:flex items-center justify-center size-10 rounded-full bg-primary/10 shrink-0">
                <Cookie className="size-5 text-primary" />
              </div>

              <div className="flex-1 space-y-1">
                <h3 className="font-semibold text-sm">We value your privacy</h3>
                <div className="space-y-1 text-sm text-muted-foreground leading-snug">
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
          // Detailed View - Expanded
          <div className="space-y-6">
            <div className="flex items-start justify-between gap-4">
              <div className="flex items-center gap-3">
                <div className="hidden sm:flex items-center justify-center size-10 rounded-full bg-primary/10 shrink-0">
                  <Settings2 className="size-5 text-primary" />
                </div>
                <div>
                  <h3 className="font-semibold text-lg">Cookie Preferences</h3>
                  <p
                    id={`${id}-description`}
                    className="text-sm text-muted-foreground"
                  >
                    Manage your cookie settings below. Necessary cookies are
                    always enabled.
                  </p>
                </div>
              </div>
              <button
                ref={closeDetailsRef}
                type="button"
                onClick={closeDetails}
                className="inline-flex min-h-11 min-w-11 items-center justify-center text-muted-foreground hover:text-foreground p-1 rounded-md hover:bg-muted"
                aria-label="Close details"
              >
                <X className="size-5" />
              </button>
            </div>

            <div
              className={cn(
                styles.preferences,
                'grid gap-3 sm:grid-cols-2 pr-2'
              )}
            >
              {/* Necessary Cookies */}
              <div className="flex items-start gap-3 p-3 rounded-xl bg-muted/50 border border-border/50">
                <div className="flex items-center justify-center size-8 rounded-lg bg-green-500/10 shrink-0">
                  <Shield className="size-4 text-green-600" />
                </div>
                <div className="flex-1">
                  <div className="flex items-center justify-between">
                    <span className="font-medium text-sm">Necessary</span>
                    <span className="text-xs text-green-600 font-medium bg-green-500/10 px-2 py-0.5 rounded-full">
                      Required
                    </span>
                  </div>
                  <p className="text-xs text-muted-foreground mt-1 leading-relaxed">
                    Essential for the website to function properly. Cannot be
                    disabled.
                  </p>
                </div>
              </div>

              {/* Functional Cookies */}
              <div className="flex items-start gap-3 p-3 rounded-xl bg-muted/50 border border-border/50">
                <input
                  type="checkbox"
                  id={`${id}-functional`}
                  checked={preferences.functional}
                  onChange={(e) =>
                    setPreferences((p) => ({
                      ...p,
                      functional: e.target.checked,
                    }))
                  }
                  className="mt-1 size-4 rounded border-gray-300 text-primary focus:ring-primary"
                />
                <label
                  htmlFor={`${id}-functional`}
                  className="flex-1 cursor-pointer select-none"
                >
                  <span className="font-medium text-sm">Functional</span>
                  <p className="text-xs text-muted-foreground mt-1 leading-relaxed">
                    Remember your preferences and settings for a better
                    experience.
                  </p>
                </label>
              </div>

              {/* Analytics Cookies */}
              <div className="flex items-start gap-3 p-3 rounded-xl bg-muted/50 border border-border/50">
                <input
                  type="checkbox"
                  id={`${id}-analytics`}
                  checked={preferences.analytics}
                  onChange={(e) =>
                    setPreferences((p) => ({
                      ...p,
                      analytics: e.target.checked,
                    }))
                  }
                  className="mt-1 size-4 rounded border-gray-300 text-primary focus:ring-primary"
                />
                <label
                  htmlFor={`${id}-analytics`}
                  className="flex-1 cursor-pointer select-none"
                >
                  <span className="font-medium text-sm">Analytics</span>
                  <p className="text-xs text-muted-foreground mt-1 leading-relaxed">
                    Help us improve our site by understanding how you use it.
                  </p>
                </label>
              </div>

              {/* Marketing Cookies */}
              <div className="flex items-start gap-3 p-3 rounded-xl bg-muted/50 border border-border/50">
                <input
                  type="checkbox"
                  id={`${id}-marketing`}
                  checked={preferences.marketing}
                  onChange={(e) =>
                    setPreferences((p) => ({
                      ...p,
                      marketing: e.target.checked,
                    }))
                  }
                  className="mt-1 size-4 rounded border-gray-300 text-primary focus:ring-primary"
                />
                <label
                  htmlFor={`${id}-marketing`}
                  className="flex-1 cursor-pointer select-none"
                >
                  <span className="font-medium text-sm">Marketing</span>
                  <p className="text-xs text-muted-foreground mt-1 leading-relaxed">
                    Allow us to show you relevant content and promotions.
                  </p>
                </label>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-end gap-3 pt-2 border-t border-border/50 mt-4">
              <Button
                variant="ghost"
                size="sm"
                onClick={closeDetails}
                className="text-muted-foreground min-h-11"
              >
                Cancel
              </Button>
              <ThemedButton
                colorRole="primary"
                size="sm"
                onClick={savePreferences}
                className="min-h-11 px-6"
              >
                Save Preferences
              </ThemedButton>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
