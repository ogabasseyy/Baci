import {
  ensureGoogleAdManagerBoot,
  ensureGoogleTag,
} from './google-ad-bootstrap';

const EDITORIAL_ANCHOR_AD_UNIT = '/23331099951/editorial_bottom_anchor';
const EDITORIAL_INTERSTITIAL_AD_UNIT = '/23331099951/editorial_interstitial';

export interface MountEditorialOutOfPageAdsOptions {
  includeAnchor?: boolean;
  includeInterstitial?: boolean;
}

export function mountEditorialOutOfPageAds({
  includeAnchor = true,
  includeInterstitial = true,
}: MountEditorialOutOfPageAdsOptions = {}): () => void {
  let disposed = false;
  const activeSlots: googletag.Slot[] = [];
  const controller = new AbortController();

  void ensureGoogleAdManagerBoot({ signal: controller.signal })
    .then(() => {
      if (disposed) {
        return;
      }

      const googletag = ensureGoogleTag();
      googletag.cmd.push(() => {
        if (
          disposed ||
          typeof googletag.defineOutOfPageSlot !== 'function' ||
          typeof googletag.pubads !== 'function'
        ) {
          return;
        }

        const formats = googletag.enums?.OutOfPageFormat;
        const pubads = googletag.pubads();
        const isCookiePromptOpen =
          typeof document !== 'undefined' &&
          document.querySelector('[data-storefront-cookie-consent]') !== null;

        const definitions: Array<
          readonly [string, googletag.OutOfPageFormatValue | undefined]
        > = [];

        if (includeAnchor && !isCookiePromptOpen) {
          definitions.push([EDITORIAL_ANCHOR_AD_UNIT, formats?.BOTTOM_ANCHOR]);
        }
        if (includeInterstitial) {
          definitions.push([
            EDITORIAL_INTERSTITIAL_AD_UNIT,
            formats?.INTERSTITIAL,
          ]);
        }

        for (const [adUnitPath, format] of definitions) {
          if (format === undefined) {
            continue;
          }
          const slot = googletag.defineOutOfPageSlot(adUnitPath, format);
          if (slot) {
            slot.addService(pubads);
            activeSlots.push(slot);
            googletag.display(slot);
          }
        }
      });
    })
    .catch(() => {
      // Out-of-page formats degrade silently when ad blockers reject gpt.js.
    });

  return () => {
    disposed = true;
    controller.abort();
    if (activeSlots.length === 0) {
      return;
    }

    const slotsToDestroy = [...activeSlots];
    activeSlots.length = 0;
    const googletag = ensureGoogleTag();
    googletag.cmd.push(() => {
      if (typeof googletag.destroySlots === 'function') {
        googletag.destroySlots(slotsToDestroy);
      }
    });
  };
}
