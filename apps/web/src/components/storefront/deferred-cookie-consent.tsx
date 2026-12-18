'use client';

import { usePathname } from 'next/navigation';
import {
  type ComponentType,
  Suspense,
  useEffect,
  useRef,
  useState,
} from 'react';
import { OGABASSEY_DOMAIN, OGABASSEY_SLUG } from '@/config/ogabassey';
import { logger } from '@/lib/logger';
import { isOgabasseyPurchasePath } from './ogabassey/is-ogabassey-purchase-path';
import { useCookieConsentController } from './use-cookie-consent-controller';

type CookieConsentDialogProps = ReturnType<typeof useCookieConsentController>;

export type CookieConsentDialogComponent =
  ComponentType<CookieConsentDialogProps>;

let cachedDialog: CookieConsentDialogComponent | null = null;
let dialogLoaderPromise: Promise<CookieConsentDialogComponent | null> | null =
  null;

export function resetCookieConsentDialogLoaderForTest(): void {
  cachedDialog = null;
  dialogLoaderPromise = null;
}

/**
 * Deduplicates lazy loading of `CookieConsentDialog` and clears any failed
 * promise so temporary network interruptions can recover without reloading.
 */
export function loadCookieConsentDialog(): Promise<CookieConsentDialogComponent | null> {
  if (cachedDialog) {
    return Promise.resolve(cachedDialog);
  }

  dialogLoaderPromise ??= import('./cookie-consent')
    .then(({ CookieConsentDialog }) => {
      cachedDialog = CookieConsentDialog;
      return cachedDialog;
    })
    .catch((error: unknown) => {
      dialogLoaderPromise = null;
      logger.warn({
        message: 'Failed to load CookieConsentDialog chunk',
        error: error instanceof Error ? error.message : String(error),
      });
      return null;
    });

  return dialogLoaderPromise;
}

/** Listen for prompt activation without fetching the dialog during startup. */
export function DeferredCookieConsent({
  merchantSlug,
}: {
  merchantSlug?: string;
}) {
  if (merchantSlug !== OGABASSEY_SLUG && merchantSlug !== OGABASSEY_DOMAIN) {
    return <ConsentPrompt />;
  }

  return (
    <Suspense fallback={null}>
      <OgabasseyConsent />
    </Suspense>
  );
}

function OgabasseyConsent() {
  const pathname = usePathname();
  // Remount on entry to cancel any scheduled prompt or visible dialog. Keep
  // one prompt across browsing pages so navigation cannot reset its timer.
  return isOgabasseyPurchasePath(pathname) ? (
    <ConsentPrompt key={pathname} manualOnly />
  ) : (
    <ConsentPrompt key="browse" />
  );
}

function ConsentPrompt({ manualOnly = false }: { manualOnly?: boolean }) {
  const controller = useCookieConsentController(manualOnly);
  const trigger = useRef<HTMLButtonElement>(null);
  const [Dialog, setDialog] = useState<CookieConsentDialogComponent | null>(
    () => (controller.isVisible ? cachedDialog : null)
  );
  const [loadFailed, setLoadFailed] = useState(false);

  useEffect(() => {
    if (!controller.isVisible || Dialog || loadFailed) return;
    let active = true;

    if (cachedDialog) {
      setDialog(() => cachedDialog);
      return;
    }

    void loadCookieConsentDialog().then((loaded) => {
      if (!active) return;
      if (loaded) {
        setDialog(() => loaded);
      } else {
        setLoadFailed(true);
      }
    });

    return () => {
      active = false;
    };
  }, [Dialog, controller.isVisible, loadFailed]);

  useEffect(() => {
    if (!controller.isVisible || !loadFailed || Dialog) return;
    const handleOnline = () => {
      setLoadFailed(false);
    };
    window.addEventListener('online', handleOnline);
    return () => {
      window.removeEventListener('online', handleOnline);
    };
  }, [Dialog, controller.isVisible, loadFailed]);

  useEffect(() => {
    if (!manualOnly || !controller.isVisible) return;
    const button = trigger.current;
    return () => button?.focus({ preventScroll: true });
  }, [manualOnly, controller.isVisible]);

  const settings = manualOnly ? (
    <div className="text-center pb-24 md:pb-2">
      <button
        type="button"
        ref={trigger}
        aria-haspopup="dialog"
        aria-expanded={controller.isVisible}
        className="min-h-11 px-3 text-xs underline underline-offset-4"
        onClick={controller.openPreferences}
      >
        Cookie settings
      </button>
    </div>
  ) : null;

  const fallback = loadFailed && (
    <div
      role="dialog"
      aria-label="Cookie preferences"
      className="fixed inset-x-4 bottom-4 z-50 mx-auto max-w-md rounded-2xl border border-store-border bg-store-background p-4 text-store-background-text shadow-lg"
    >
      <p className="text-sm leading-relaxed">
        {manualOnly
          ? 'Could not load cookie settings. Your preferences have not changed.'
          : 'Optional tracking stays off until cookie preferences finish loading.'}
      </p>
      <div className="mt-3 flex flex-wrap gap-2">
        <button
          type="button"
          onClick={() => setLoadFailed(false)}
          className="min-h-11 rounded-lg bg-store-primary px-4 py-2 text-sm font-semibold text-store-primary-text"
        >
          Retry
        </button>
        <button
          type="button"
          onClick={
            manualOnly
              ? () => controller.setShowDetails(false)
              : controller.acceptNecessary
          }
          className="min-h-11 rounded-lg border border-store-border px-4 py-2 text-sm font-medium text-store-background-text"
        >
          {manualOnly ? 'Cancel' : 'Essential Only'}
        </button>
      </div>
    </div>
  );

  return (
    <>
      {settings}
      {controller.isVisible && (Dialog ? <Dialog {...controller} /> : fallback)}
    </>
  );
}
