'use client';

import { applyStoredConsent, initializeConsentMode } from '@/lib/consent-mode';
import { deriveGptPageContext } from './derive-gpt-page-context';
import { getGoogleAdManagerPath, registerTargetingRefresh } from './gpt-page-path';

export { setGoogleAdManagerPath } from './gpt-page-path';

let servicesConfigured = false;
let consentListenerRegistered = false;

export function ensureAdConsentModeSynced() {
  initializeConsentMode();
  applyStoredConsent();

  if (!consentListenerRegistered) {
    const syncConsent = () => applyStoredConsent();
    window.addEventListener('cookie-consent-updated', syncConsent);
    window.addEventListener('storage', syncConsent);
    consentListenerRegistered = true;
  }
}

export function ensureGoogleTag() {
  window.googletag =
    window.googletag ||
    ({
      cmd: [] as unknown as googletag.CommandArray,
    } as typeof window.googletag);

  return window.googletag;
}

export function isGoogleTagServicesConfigured(
  googletag: typeof window.googletag
): boolean {
  return servicesConfigured && typeof googletag.pubads === 'function';
}

function configurePageAdSettings(
  googletag: typeof window.googletag,
  pubAdsService: googletag.PubAdsService
) {
  if (typeof googletag.setConfig === 'function') {
    googletag.setConfig({
      collapseDiv: 'ON_NO_FILL',
      singleRequest: true,
    });
    return;
  }

  pubAdsService.enableSingleRequest();
  pubAdsService.collapseEmptyDivs();
}

function setPagePathTargeting(
  googletag: typeof window.googletag,
  pubAdsService: googletag.PubAdsService
) {
  const { iabContentIds, targeting } = deriveGptPageContext(getGoogleAdManagerPath());

  if (typeof googletag.setConfig === 'function') {
    googletag.setConfig({
      pps: {
        taxonomies: {
          IAB_CONTENT_2_2: {
            values: iabContentIds,
          },
        },
      },
      targeting,
    });
    return;
  }

  for (const [key, value] of Object.entries(targeting)) {
    if (value !== null) {
      pubAdsService.setTargeting(key, value);
    } else {
      pubAdsService.clearTargeting?.(key);
    }
  }
}

export function configureGoogleTagServices(resolve: () => void) {
  const googletag = ensureGoogleTag();

  googletag.cmd.push(() => {
    const pubAdsService = googletag.pubads();

    if (!servicesConfigured) {
      configurePageAdSettings(googletag, pubAdsService);
      googletag.enableServices();
      servicesConfigured = true;
      registerTargetingRefresh(refreshPageTargeting);
    }

    setPagePathTargeting(googletag, pubAdsService);
    resolve();
  });
}

function refreshPageTargeting() {
  const googletag = ensureGoogleTag();

  if (!isGoogleTagServicesConfigured(googletag)) {
    return;
  }

  googletag.cmd.push(() => {
    setPagePathTargeting(googletag, googletag.pubads());
  });
}
