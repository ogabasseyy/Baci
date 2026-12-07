import type { WebBrowserCustomTabsResults } from 'expo-web-browser';

export interface CustomTabsSelection {
  browserPackage?: string;
  hasSupportingBrowser: boolean;
}

export function selectCustomTabsBrowser(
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
    hasSupportingBrowser: browserPackages.length > 0,
  };
}

export function isBrowserLaunchFailure(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const record = error as { name?: unknown; message?: unknown };
  const text = `${String(record.name || '')} ${String(record.message || '')}`;
  return /activitynotfound|no matching browser activity found|nomatchingactivity|securityexception|permission denial|not exported|custom tabs/i.test(
    text
  );
}
