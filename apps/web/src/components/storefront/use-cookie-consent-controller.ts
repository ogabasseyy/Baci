'use client';

import { useEffect, useRef, useState } from 'react';
import { getStoredConsent, updateConsentMode } from '@/lib/consent-mode';
import { waitForLcpWindowEnd } from '@/lib/posthog/wait-for-lcp';

import {
  CONSENT_CLOSE_ANIMATION_MS,
  COOKIE_CONSENT_KEY,
  type CookiePreferences,
  POST_LCP_CONSENT_DELAY_MS,
} from './cookie-consent-types';
import { parseCookiePreferences } from './parse-cookie-preferences';

const defaultPreferences: CookiePreferences = {
  necessary: true,
  analytics: false,
  marketing: false,
  functional: false,
};

/** Owns consent persistence, prompt timing and preference actions. */
export function useCookieConsentController(manualOnly = false) {
  const [isVisible, setIsVisible] = useState(false);
  const [isClosing, setIsClosing] = useState(false);
  const [showDetails, setShowDetails] = useState(false);
  const [saveError, setSaveError] = useState<'storage' | 'conflict' | null>(
    null
  );
  const openedChoice = useRef<CookiePreferences | null>(null);
  const [preferences, setPreferences] =
    useState<CookiePreferences>(defaultPreferences);
  const closeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (manualOnly) return;

    // Check if consent has already been given
    const savedConsent = parseCookiePreferences(getStoredConsent());
    if (savedConsent) {
      return;
    }

    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const cleanupListeners = () => {
      window.removeEventListener('click', schedulePromptAfterInteraction);
      window.removeEventListener('keydown', schedulePromptAfterInteraction);
    };

    const showPrompt = () => {
      if (cancelled) {
        return;
      }
      cancelled = true;
      if (timer !== undefined) {
        clearTimeout(timer);
        timer = undefined;
      }
      cleanupListeners();
      setIsVisible(true);
    };

    // Defer mounting until after the current click/keydown finishes so the
    // fixed bottom banner never intercepts a first tap on a bottom control.
    const schedulePromptAfterInteraction = () => {
      if (cancelled) {
        return;
      }
      cleanupListeners();
      if (timer !== undefined) {
        clearTimeout(timer);
      }
      timer = setTimeout(showPrompt, 0);
    };

    window.addEventListener('click', schedulePromptAfterInteraction, {
      once: true,
      passive: true,
    });
    window.addEventListener('keydown', schedulePromptAfterInteraction, {
      once: true,
    });

    // Defer cold-load consent prompt until after LCP settles + 6s so the
    // backdrop-blur dialog never competes with hydration or obscures links
    // during Lighthouse audits. First completed interaction opens it cleanly.
    void waitForLcpWindowEnd().then(() => {
      if (cancelled || timer !== undefined) {
        return;
      }
      timer = setTimeout(showPrompt, POST_LCP_CONSENT_DELAY_MS);
    });

    return () => {
      cancelled = true;
      if (timer !== undefined) {
        clearTimeout(timer);
      }
      cleanupListeners();
    };
  }, [manualOnly]);

  // Clean up exit animation timer on unmount
  useEffect(() => {
    return () => {
      if (closeTimerRef.current) clearTimeout(closeTimerRef.current);
    };
  }, []);

  const saveConsent = (prefs: CookiePreferences) => {
    // Reload an externally changed choice instead of silently overwriting a
    // withdrawal from another tab with the editor's older draft.
    if (manualOnly) {
      const current = parseCookiePreferences(getStoredConsent());
      const opened = openedChoice.current;
      if (
        current?.analytics !== opened?.analytics ||
        current?.marketing !== opened?.marketing ||
        current?.functional !== opened?.functional
      ) {
        openedChoice.current = current;
        setPreferences(current ?? defaultPreferences);
        setSaveError('conflict');
        return;
      }
    }
    try {
      localStorage.setItem(
        COOKIE_CONSENT_KEY,
        JSON.stringify({
          ...prefs,
          timestamp: new Date().toISOString(),
        })
      );
    } catch {
      // Do not grant tracking consent until the choice is persisted.
      setSaveError('storage');
      return;
    }
    setSaveError(null);

    // Trigger exit animation, then unmount after it completes
    setIsClosing(true);
    closeTimerRef.current = setTimeout(
      () => setIsVisible(false),
      CONSENT_CLOSE_ANIMATION_MS
    );

    // Update Google Consent Mode v2
    updateConsentMode({
      analytics: prefs.analytics,
      marketing: prefs.marketing,
      functional: prefs.functional,
    });

    // Dispatch event for analytics to pick up
    window.dispatchEvent(
      new CustomEvent('cookie-consent-updated', {
        detail: prefs,
      })
    );
  };

  const openPreferences = () => {
    if (closeTimerRef.current) clearTimeout(closeTimerRef.current);
    openedChoice.current = parseCookiePreferences(getStoredConsent());
    setPreferences(openedChoice.current ?? defaultPreferences);
    setSaveError(null);
    setIsClosing(false);
    setShowDetails(true);
    setIsVisible(true);
  };

  const acceptAll = () => {
    const allAccepted: CookiePreferences = {
      necessary: true,
      analytics: true,
      marketing: true,
      functional: true,
    };
    setPreferences(allAccepted);
    saveConsent(allAccepted);
  };

  const acceptNecessary = () => {
    saveConsent(defaultPreferences);
  };

  const savePreferences = () => {
    saveConsent(preferences);
  };

  return {
    isVisible,
    isClosing,
    showDetails,
    setShowDetails: (show: boolean) => {
      setShowDetails(show);
      // A manually opened editor has no banner to return to.
      if (manualOnly && !show) setIsVisible(false);
    },
    openPreferences,
    hasStorageError: saveError === 'storage',
    hasConsentConflict: saveError === 'conflict',
    preferences,
    setPreferences,
    acceptAll,
    acceptNecessary,
    savePreferences,
  };
}
