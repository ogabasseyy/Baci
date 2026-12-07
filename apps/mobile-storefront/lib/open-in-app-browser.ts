import type {
  WebBrowserCustomTabsResults,
  WebBrowserOpenOptions,
  WebBrowserResult,
  WebBrowserResultType,
} from 'expo-web-browser';
import * as WebBrowser from 'expo-web-browser';
import { Linking, Platform } from 'react-native';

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

interface CustomTabsSelection {
  browserPackage?: string;
  hasSupportingBrowser: boolean;
}

function selectCustomTabsBrowser(
  browsers: WebBrowserCustomTabsResults
): CustomTabsSelection {
  const browserPackages = Array.isArray(browsers.browserPackages)
    ? browsers.browserPackages
    : [];
  const servicePackages = Array.isArray(browsers.servicePackages)
    ? browsers.servicePackages
    : [];
  const candidates = [
    browsers.preferredBrowserPackage,
    browsers.defaultBrowserPackage,
    ...servicePackages,
  ];
  const browserPackage = candidates.find(
    (candidate): candidate is string =>
      typeof candidate === 'string' && browserPackages.includes(candidate)
  );

  return {
    browserPackage,
    hasSupportingBrowser: Boolean(browserPackage),
  };
}

function isBrowserLaunchFailure(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const record = error as { name?: unknown; message?: unknown };
  const text = `${String(record.name || '')} ${String(record.message || '')}`;
  return /activitynotfound|no matching browser activity found|nomatchingactivity|securityexception|permission denial|not exported|custom tabs/i.test(
    text
  );
}

/**
 * Opens an external URL in an in-app browser without routing Android through
 * Expo's BrowserProxyActivity. On some Android devices, a third-party app with
 * an unexported activity matching HTTPS URLs causes BrowserProxyActivity's
 * trampoline launch to crash natively with a SecurityException. Selecting a
 * verified Custom Tabs browser package and launching directly with
 * `useProxyActivity: false` prevents the crash and allows JS to fall back to
 * `Linking.openURL` if Custom Tabs cannot open.
 */
export async function openInAppBrowser(
  url: string,
  options?: WebBrowserOpenOptions,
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

  if (platform !== 'android') {
    return options
      ? webBrowser.openBrowserAsync(url, options)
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

  if (selection.hasSupportingBrowser) {
    try {
      const showInRecents = options?.showInRecents ?? false;
      const createTask = options?.createTask ?? showInRecents;
      const androidOptions: WebBrowserOpenOptions = {
        ...options,
        createTask,
        showInRecents,
        useProxyActivity: false,
        ...(selection.browserPackage
          ? { browserPackage: selection.browserPackage }
          : {}),
      };
      return await webBrowser.openBrowserAsync(url, androidOptions);
    } catch (error) {
      if (!isBrowserLaunchFailure(error)) throw error;
    }
  }

  await linking.openURL(url);
  return { type: 'opened' as WebBrowserResultType };
}
