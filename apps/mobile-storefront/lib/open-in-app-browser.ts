import type {
  WebBrowserCustomTabsResults,
  WebBrowserOpenOptions,
  WebBrowserResult,
  WebBrowserResultType,
} from 'expo-web-browser';
import * as WebBrowser from 'expo-web-browser';
import { Linking, Platform } from 'react-native';
import {
  type CustomTabsSelection,
  isBrowserLaunchFailure,
  selectCustomTabsBrowser,
} from './android-custom-tabs';

export interface InAppBrowserModule {
  openBrowserAsync: (
    url: string,
    options?: WebBrowserOpenOptions
  ) => Promise<WebBrowserResult>;
  getCustomTabsSupportingBrowsersAsync?: () => Promise<WebBrowserCustomTabsResults>;
}

interface LinkingAdapter {
  openURL: (url: string) => Promise<unknown>;
}

export interface OpenInAppBrowserOptions extends WebBrowserOpenOptions {
  /**
   * Opt-in fallback to `Linking.openURL` when no verified Android Custom Tabs
   * browser can open. Keep `false` (default) for sensitive checkout/session
   * URLs so they fail closed instead of dispatching to arbitrary HTTPS handlers.
   */
  allowExternalFallback?: boolean;
}

/**
 * Opens an external URL in an in-app browser without routing Android through
 * Expo's BrowserProxyActivity. Selecting a verified Custom Tabs package and
 * launching directly with `useProxyActivity: false` prevents native
 * SecurityException crashes when third-party apps register unexported HTTPS
 * activities. Fails closed by default on Android if no verified Custom Tabs
 * browser can launch.
 */
export async function openInAppBrowser(
  url: string,
  options?: OpenInAppBrowserOptions,
  deps?: {
    linking?: LinkingAdapter;
    platform?: string;
    webBrowser?: InAppBrowserModule;
  }
): Promise<WebBrowserResult> {
  const webBrowser = deps?.webBrowser ?? WebBrowser;
  const linking = deps?.linking ?? Linking;
  // Android-only Custom Tabs package selection and proxy-activity bypass;
  // iOS (SFSafariViewController) and web do not use BrowserProxyActivity.
  const platform = deps?.platform ?? Platform.OS;

  const { allowExternalFallback = false, ...browserOptions } = options ?? {};
  const hasBrowserOptions = Object.keys(browserOptions).length > 0;

  if (platform !== 'android') {
    return hasBrowserOptions
      ? webBrowser.openBrowserAsync(url, browserOptions)
      : webBrowser.openBrowserAsync(url);
  }

  let selection: CustomTabsSelection = {
    hasSupportingBrowser: true,
  };
  if (typeof webBrowser.getCustomTabsSupportingBrowsersAsync === 'function') {
    try {
      selection = selectCustomTabsBrowser(
        await webBrowser.getCustomTabsSupportingBrowsersAsync()
      );
    } catch {
      selection = { hasSupportingBrowser: false };
    }
  }

  let launchError: unknown;
  if (selection.hasSupportingBrowser) {
    try {
      const showInRecents = browserOptions.showInRecents ?? false;
      const createTask = browserOptions.createTask ?? showInRecents;
      const androidOptions: WebBrowserOpenOptions = {
        ...browserOptions,
        createTask,
        showInRecents,
        useProxyActivity: false,
        ...(selection.browserPackage
          ? { browserPackage: selection.browserPackage }
          : {}),
      };
      return await webBrowser.openBrowserAsync(url, androidOptions);
    } catch (error) {
      if (!isBrowserLaunchFailure(error) || !allowExternalFallback) {
        throw error;
      }
      launchError = error;
    }
  }

  if (!allowExternalFallback) {
    throw (
      launchError ?? new Error('No verified Android Custom Tabs browser found')
    );
  }

  await linking.openURL(url);
  return { type: 'opened' as WebBrowserResultType };
}
