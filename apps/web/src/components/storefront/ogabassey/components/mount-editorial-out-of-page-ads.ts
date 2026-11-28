import {
  ensureGoogleAdManagerBoot,
  ensureGoogleTag,
} from './google-ad-bootstrap';

const EDITORIAL_ANCHOR_AD_UNIT = '/23331099951/editorial_bottom_anchor';
const EDITORIAL_INTERSTITIAL_AD_UNIT = '/23331099951/editorial_interstitial';

export function mountEditorialOutOfPageAds(): () => void {
  let disposed = false;
  const activeSlots: googletag.Slot[] = [];

  void ensureGoogleAdManagerBoot()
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

        const definitions: ReadonlyArray<
          readonly [string, googletag.OutOfPageFormatValue | undefined]
        > = [
          [EDITORIAL_ANCHOR_AD_UNIT, formats?.BOTTOM_ANCHOR],
          [EDITORIAL_INTERSTITIAL_AD_UNIT, formats?.INTERSTITIAL],
        ];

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
