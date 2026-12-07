import type { WebBrowserCustomTabsResults } from 'expo-web-browser';

export interface CustomTabsSelection {
  browserPackage?: string;
  candidatePackages: string[];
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
  const rawCandidates = [
    browsers.preferredBrowserPackage,
    browsers.defaultBrowserPackage,
    ...servicePackages,
    ...browserPackages,
  ];
  const candidatePackages: string[] = [];
  for (const candidate of rawCandidates) {
    if (
      typeof candidate === 'string' &&
      browserPackages.includes(candidate) &&
      !candidatePackages.includes(candidate)
    ) {
      candidatePackages.push(candidate);
    }
  }

  return {
    browserPackage: candidatePackages[0],
    candidatePackages,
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
