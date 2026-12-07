import type {
  WebBrowserCustomTabsResults,
  WebBrowserOpenOptions,
  WebBrowserResult,
} from 'expo-web-browser';
import * as WebBrowser from 'expo-web-browser';
import { Platform } from 'react-native';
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

/**
 * Opens an external URL in an in-app browser without routing Android through
 * Expo's BrowserProxyActivity. Tries verified Custom Tabs packages first with
 * `useProxyActivity: false` (recovering across secondary candidates on launch
 * failure), falls back to a direct `useProxyActivity: false` Custom Tab launch
 * when a browser is present without a pinnable package, and fails closed
 * without implicit `Linking.openURL` dispatch when no Custom Tabs browser can
 * launch.
 */
export async function openInAppBrowser(
  url: string,
  options?: WebBrowserOpenOptions,
  deps?: {
    platform?: string;
    webBrowser?: InAppBrowserModule;
  }
): Promise<WebBrowserResult> {
  const webBrowser = deps?.webBrowser ?? WebBrowser;
  // Android-only Custom Tabs package selection and proxy-activity bypass;
  // iOS (SFSafariViewController) and web do not use BrowserProxyActivity.
  const platform = deps?.platform ?? Platform.OS;

  if (platform !== 'android') {
    return options
      ? webBrowser.openBrowserAsync(url, options)
      : webBrowser.openBrowserAsync(url);
  }

  let selection: CustomTabsSelection = {
    candidatePackages: [],
    hasSupportingBrowser: false,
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

  if (!selection.hasSupportingBrowser) {
    throw new Error('No Android Custom Tabs browser found');
  }

  const showInRecents = options?.showInRecents ?? false;
  const createTask = options?.createTask ?? showInRecents;
  const baseAndroidOptions: WebBrowserOpenOptions = {
    ...options,
    createTask,
    showInRecents,
    useProxyActivity: false,
  };

  const packagesToTry: Array<string | undefined> =
    selection.candidatePackages.length > 0
      ? selection.candidatePackages
      : [undefined];

  let lastLaunchError: unknown;
  for (const browserPackage of packagesToTry) {
    try {
      return await webBrowser.openBrowserAsync(url, {
        ...baseAndroidOptions,
        ...(browserPackage ? { browserPackage } : {}),
      });
    } catch (error) {
      if (!isBrowserLaunchFailure(error)) throw error;
      lastLaunchError = error;
    }
  }

  throw lastLaunchError ?? new Error('No Android Custom Tabs browser found');
}
