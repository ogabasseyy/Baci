'use client';

import type React from 'react';
import {
  createContext,
  use,
  useEffect,
  useLayoutEffect,
  useState,
  useSyncExternalStore,
} from 'react';
import {
  createCommittedSnapshotStore,
  type CommittedSnapshotStore,
} from '@/lib/committed-snapshot-store';
import {
  V2ThemeContext,
  type V2ThemeMode,
  getNoTheme,
  subscribeToMissingTheme,
} from './v2-theme-context-def';

export type { V2ThemeMode };
const MAX_BROWSER_TIMEOUT_MS = 2_147_000_000;

const THEME_COOKIE_NAME = 'storefront-theme-v2';

/**
 * Helper to get cookie value (client-side only)
 */
function getCookie(name: string): string | undefined {
  if (typeof document === 'undefined') return undefined;
  // Escape special characters in cookie name to prevent ReDoS
  const safeName = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  // nosemgrep: javascript.lang.security.audit.detect-non-literal-regexp.detect-non-literal-regexp
  const match = document.cookie.match(new RegExp(`(^| )${safeName}=([^;]+)`));
  return match ? match[2] : undefined;
}

/**
 * Helper to set cookie (client-side only)
 * Cookie expires in 30 days
 */
function setCookie(name: string, value: string): void {
  if (typeof document === 'undefined') return;
  const expires = new Date();
  expires.setTime(expires.getTime() + 30 * 24 * 60 * 60 * 1000);
  document.cookie = `${name}=${value};expires=${expires.toUTCString()};path=/;SameSite=Lax`;
}

export const useV2Theme = () => {
  const store = use(V2ThemeContext);
  const snapshot = useSyncExternalStore(
    store?.subscribe ?? subscribeToMissingTheme,
    store?.getSnapshot ?? getNoTheme,
    store?.getServerSnapshot ?? getNoTheme
  );
  if (!snapshot) {
    throw new Error('useV2Theme must be used within a V2ThemeProvider');
  }
  return snapshot;
};


interface V2ThemeProviderProps {
  children: React.ReactNode;
  enabled?: boolean;
  /** Initial theme from server (read from cookie) - enables SSR consistency */
  initialTheme?: V2ThemeMode;
}

export const V2ThemeProvider: React.FC<V2ThemeProviderProps> = ({
  children,
  enabled = true,
  initialTheme,
}) => {
  // Explicit user choice (toggle) wins over the resolved default.
  const [userTheme, setUserTheme] = useState<V2ThemeMode>('standard');

  // The server and first client render agree. Reading document.cookie in
  // a snapshot getter forces synchronous browser work on each React retry.
  const theme = enabled ? userTheme : 'standard';

  useEffect(() => {
    if (!enabled) {
      return undefined;
    }
    const isDecember = new Date().getMonth() === 11;
    const cookieTheme = getCookie(THEME_COOKIE_NAME);
    const now = new Date();
    // The reset is the next January, never January of the current year.
    // A past deadline schedules an immediate context update during hydration.
    const boundary = new Date(now.getFullYear() + 1, 0, 1);
    let timer: number | undefined;
    const schedule = () => {
      const remainingMs = Math.max(0, boundary.getTime() - Date.now());
      timer = window.setTimeout(
        () => {
          if (remainingMs > MAX_BROWSER_TIMEOUT_MS) {
            schedule();
            return;
          }
          setUserTheme('standard');
          setCookie(THEME_COOKIE_NAME, 'standard');
        },
        Math.min(remainingMs, MAX_BROWSER_TIMEOUT_MS)
      );
    };
    schedule();

    // CRITICAL FIX: Clear the santa cookie outside December
    // This ensures Santa mode is NEVER shown in January onwards
    if (!isDecember) {
      setUserTheme('standard');
      if (cookieTheme === 'santa' || initialTheme === 'santa') {
        setCookie(THEME_COOKIE_NAME, 'standard');
      }
      return () => {
        if (timer !== undefined) window.clearTimeout(timer);
      };
    }

    if (cookieTheme === 'standard' || cookieTheme === 'santa') {
      setUserTheme(cookieTheme);
      return () => {
        if (timer !== undefined) window.clearTimeout(timer);
      };
    }

    // If no cookie and no server-provided theme, persist the December default
    setUserTheme(initialTheme ?? 'santa');
    if (!initialTheme) {
      setCookie(THEME_COOKIE_NAME, 'santa');
    }
    return () => window.clearTimeout(timer);
  }, [enabled, initialTheme]);

  const setTheme = (newTheme: V2ThemeMode) => {
    if (newTheme === 'santa' && new Date().getMonth() !== 11) {
      setUserTheme('standard');
      setCookie(THEME_COOKIE_NAME, 'standard');
      return;
    }
    setUserTheme(newTheme);
    setCookie(THEME_COOKIE_NAME, newTheme);
  };

  const toggleTheme = () => {
    if (new Date().getMonth() !== 11) {
      setTheme('standard');
      return;
    }
    const newTheme = theme === 'standard' ? 'santa' : 'standard';
    setTheme(newTheme);
  };

  const value = { theme, setTheme, toggleTheme };
  const [store] = useState(() => createCommittedSnapshotStore(value));
  useLayoutEffect(() => store.publish(value));

  return (
    <V2ThemeContext.Provider value={store}>{children}</V2ThemeContext.Provider>
  );
};
