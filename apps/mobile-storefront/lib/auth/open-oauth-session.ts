import type {
  AuthSessionOpenOptions,
  WebBrowserAuthSessionResult,
  WebBrowserCustomTabsResults,
  WebBrowserOpenOptions,
  WebBrowserResult,
  WebBrowserResultType,
} from 'expo-web-browser';
import { AppState, Linking, Platform } from 'react-native';
import {
  type CustomTabsSelection,
  isBrowserLaunchFailure,
  selectCustomTabsBrowser,
} from '@/lib/android-custom-tabs';
import type { OAuthLaunchMetadata } from './oauth-telemetry';

type UrlEvent = { url: string };
type UrlSubscription = { remove: () => void };
type AppStateStatus = 'active' | string;

const EXTERNAL_REDIRECT_GRACE_MS = 1_000;

/**
 * OEM and proxy browsers that frequently break Google OAuth or custom-scheme
 * callbacks (for example Transsion HiOS Phoenix/HiBrowser on Tecno/Infinix
 * phones). Keep them as last-resort Custom Tabs candidates when a standard
 * browser such as Chrome is available.
 */
const DEPRIORITIZED_OAUTH_BROWSER_PACKAGES = new Set([
  'com.transsion.phoenix',
  'com.transsion.browser',
  'com.talpa.hibrowser',
  'com.phoenix.browser',
  'com.opera.mini.native',
  'com.UCMobile.intl',
]);

export interface OAuthBrowserModule {
  openAuthSessionAsync: (
    url: string,
    redirectUrl?: string | null,
    options?: AuthSessionOpenOptions
  ) => Promise<WebBrowserAuthSessionResult>;
  openBrowserAsync?: (
    url: string,
    options?: WebBrowserOpenOptions
  ) => Promise<WebBrowserResult>;
  getCustomTabsSupportingBrowsersAsync?: () => Promise<WebBrowserCustomTabsResults>;
}

interface LinkingAdapter {
  addEventListener: (
    event: 'url',
    listener: (event: UrlEvent) => void
  ) => UrlSubscription;
  openURL: (url: string) => Promise<unknown>;
}

interface AppStateAdapter {
  currentState?: AppStateStatus | null;
  addEventListener: (
    event: 'change',
    listener: (state: AppStateStatus) => void
  ) => UrlSubscription;
}

function normalizePathname(pathname: string): string {
  return pathname.replace(/\/+$/, '');
}

function matchesRedirectUrl(callbackUrl: string, redirectUrl: string): boolean {
  try {
    const callback = new URL(callbackUrl);
    const redirect = new URL(redirectUrl);
    return (
      callback.protocol === redirect.protocol &&
      callback.hostname === redirect.hostname &&
      callback.port === redirect.port &&
      normalizePathname(callback.pathname) ===
        normalizePathname(redirect.pathname)
    );
  } catch {
    return false;
  }
}

function prioritizeOAuthPackages(candidatePackages: string[]): string[] {
  const standard: string[] = [];
  const deprioritized: string[] = [];
  for (const pkg of candidatePackages) {
    if (DEPRIORITIZED_OAUTH_BROWSER_PACKAGES.has(pkg)) {
      deprioritized.push(pkg);
    } else {
      standard.push(pkg);
    }
  }
  return [...standard, ...deprioritized];
}

function getImmediateTerminalResultType(
  result: unknown
): WebBrowserResultType | null {
  if (!result || typeof result !== 'object') return null;
  const type = (result as { type?: unknown }).type;
  if (type === 'cancel' || type === 'dismiss' || type === 'locked') {
    return type as WebBrowserResultType;
  }
  return null;
}

function runAndroidRedirectSession({
  appState,
  launch,
  linking,
  redirectUrl,
}: {
  appState: AppStateAdapter;
  launch: () => Promise<unknown>;
  linking: LinkingAdapter;
  redirectUrl: string;
}): Promise<WebBrowserAuthSessionResult> {
  return new Promise((resolve, reject) => {
    let opened = false;
    let settled = false;
    let appStateSubscription: UrlSubscription | undefined;
    let urlSubscription: UrlSubscription | undefined;
    let cancellationTimer: ReturnType<typeof setTimeout> | undefined;
    let activeBeforeLaunchResolved = false;
    let initialAppStateObserved =
      appState.currentState !== null && appState.currentState !== undefined;

    const clearCancellationTimer = () => {
      if (cancellationTimer !== undefined) {
        clearTimeout(cancellationTimer);
        cancellationTimer = undefined;
      }
    };
    const cleanup = () => {
      clearCancellationTimer();
      urlSubscription?.remove();
      appStateSubscription?.remove();
    };
    const settle = (result: WebBrowserAuthSessionResult) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(result);
    };
    const scheduleCancellation = () => {
      if (settled) return;
      cancellationTimer ??= setTimeout(() => {
        cancellationTimer = undefined;
        settle({ type: 'cancel' as WebBrowserResultType });
      }, EXTERNAL_REDIRECT_GRACE_MS);
    };

    urlSubscription = linking.addEventListener(
      'url',
      ({ url: callbackUrl }) => {
        if (matchesRedirectUrl(callbackUrl, redirectUrl)) {
          settle({ type: 'success', url: callbackUrl });
        }
      }
    );
    appStateSubscription = appState.addEventListener('change', (state) => {
      if (!initialAppStateObserved) {
        initialAppStateObserved = true;
        return;
      }
      if (!opened) {
        activeBeforeLaunchResolved = state === 'active';
        return;
      }
      if (state === 'active') {
        // Linking may deliver the redirect immediately after AppState returns
        // to active; let that callback win before treating the session as a
        // user cancellation.
        scheduleCancellation();
      } else {
        clearCancellationTimer();
      }
    });

    launch().then(
      (launchResult) => {
        if (settled) return;
        const terminalType = getImmediateTerminalResultType(launchResult);
        if (terminalType) {
          settle({ type: terminalType });
          return;
        }
        opened = true;
        if (activeBeforeLaunchResolved) scheduleCancellation();
      },
      (error) => {
        if (settled) return;
        settled = true;
        cleanup();
        reject(error);
      }
    );
  });
}

/**
 * Opens the Google OAuth flow without routing Android through Expo's
 * BrowserProxyActivity or expo-web-browser's zero-grace-period Android
 * AppState race. We prefer standard Custom Tabs browsers over OEM/proxy
 * browsers (such as Transsion Phoenix/HiBrowser), launch in a dedicated task
 * with `useProxyActivity: false` so 2FA switches survive MainActivity's
 * singleTask mode, wait for the redirect with a grace period after AppState
 * becomes active, and fall back to Linking.openURL when Custom Tabs fail.
 */
export async function openOAuthSession({
  appState = AppState,
  linking = Linking,
  onLaunchMetadata,
  platform = Platform.OS,
  redirectUrl,
  url,
  webBrowser,
}: {
  appState?: AppStateAdapter;
  linking?: LinkingAdapter;
  onLaunchMetadata?: (metadata: OAuthLaunchMetadata) => void;
  platform?: string;
  redirectUrl: string;
  url: string;
  webBrowser: OAuthBrowserModule;
}): Promise<WebBrowserAuthSessionResult> {
  if (platform !== 'android') {
    onLaunchMetadata?.({ launchMode: 'auth_session' });
    return webBrowser.openAuthSessionAsync(url, redirectUrl, {
      showInRecents: true,
    });
  }

  let selection: CustomTabsSelection = {
    candidatePackages: [],
    hasSupportingBrowser: true,
  };
  if (typeof webBrowser.getCustomTabsSupportingBrowsersAsync === 'function') {
    try {
      selection = selectCustomTabsBrowser(
        await webBrowser.getCustomTabsSupportingBrowsersAsync()
      );
    } catch {
      selection = { candidatePackages: [], hasSupportingBrowser: false };
    }
  }

  const orderedCandidates = prioritizeOAuthPackages(
    selection.candidatePackages
  );

  if (selection.hasSupportingBrowser) {
    const packagesToTry: Array<string | undefined> =
      orderedCandidates.length > 0 ? orderedCandidates : [undefined];

    for (const browserPackage of packagesToTry) {
      const options: AuthSessionOpenOptions = {
        createTask: true,
        showInRecents: true,
        useProxyActivity: false,
        ...(browserPackage ? { browserPackage } : {}),
      };
      try {
        onLaunchMetadata?.({
          browserPackage,
          candidateCount: orderedCandidates.length,
          launchMode: 'custom_tabs',
        });
        if (typeof webBrowser.openBrowserAsync === 'function') {
          const openBrowserAsync = webBrowser.openBrowserAsync;
          return await runAndroidRedirectSession({
            appState,
            launch: () => openBrowserAsync(url, options),
            linking,
            redirectUrl,
          });
        }
        return await webBrowser.openAuthSessionAsync(url, redirectUrl, options);
      } catch (error) {
        if (!isBrowserLaunchFailure(error)) throw error;
      }
    }
  }

  onLaunchMetadata?.({
    candidateCount: orderedCandidates.length,
    launchMode: 'external_linking',
  });
  return runAndroidRedirectSession({
    appState,
    launch: () => linking.openURL(url),
    linking,
    redirectUrl,
  });
}
