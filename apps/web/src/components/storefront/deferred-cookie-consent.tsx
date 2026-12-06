'use client';

import { type ComponentType, useEffect, useState } from 'react';
import { logger } from '@/lib/logger';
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
export function DeferredCookieConsent() {
  const controller = useCookieConsentController();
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

  if (!controller.isVisible) return null;

  if (Dialog) {
    return <Dialog {...controller} />;
  }

  if (!loadFailed) return null;

  return (
    <div
      role="dialog"
      aria-label="Cookie preferences"
      className="fixed inset-x-4 bottom-4 z-50 mx-auto max-w-md rounded-2xl border border-store-border bg-store-background p-4 text-store-background-text shadow-lg"
    >
      <p className="text-sm leading-relaxed">
        Optional tracking stays off until cookie preferences finish loading.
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
          onClick={controller.acceptNecessary}
          className="min-h-11 rounded-lg border border-store-border px-4 py-2 text-sm font-medium text-store-background-text"
        >
          Essential Only
        </button>
      </div>
    </div>
  );
}
