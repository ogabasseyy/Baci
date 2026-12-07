import type {
  WebBrowserCustomTabsResults,
  WebBrowserOpenOptions,
  WebBrowserResult,
} from 'expo-web-browser';
import * as WebBrowser from 'expo-web-browser';
import { Platform } from 'react-native';
import { selectCustomTabsBrowser } from './android-custom-tabs';

export interface InAppBrowserModule {
  openBrowserAsync: (
    url: string,
    options?: WebBrowserOpenOptions
  ) => Promise<WebBrowserResult>;
  getCustomTabsSupportingBrowsersAsync?: () => Promise<WebBrowserCustomTabsResults>;
}

/**
 * Opens an external URL in an in-app browser without routing Android through
 * Expo's BrowserProxyActivity. Selecting a verified Custom Tabs package and
 * launching directly with `useProxyActivity: false` prevents native
 * SecurityException crashes when third-party apps register unexported HTTPS
 * activities. Fails closed on Android if no verified Custom Tabs browser can
 * be resolved or launched so sensitive checkout/session links never silently
 * dispatch to arbitrary HTTPS handlers.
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

  let browserPackage: string | undefined;
  if (typeof webBrowser.getCustomTabsSupportingBrowsersAsync === 'function') {
    try {
      browserPackage = selectCustomTabsBrowser(
        await webBrowser.getCustomTabsSupportingBrowsersAsync()
      ).browserPackage;
    } catch {
      browserPackage = undefined;
    }
  }

  if (!browserPackage) {
    throw new Error('No verified Android Custom Tabs browser found');
  }

  const showInRecents = options?.showInRecents ?? false;
  const createTask = options?.createTask ?? showInRecents;
  const androidOptions: WebBrowserOpenOptions = {
    ...options,
    createTask,
    showInRecents,
    useProxyActivity: false,
    browserPackage,
  };
  return await webBrowser.openBrowserAsync(url, androidOptions);
}
