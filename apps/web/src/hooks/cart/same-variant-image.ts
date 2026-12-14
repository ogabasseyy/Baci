import { unwrapOgabasseyRawAssetUrl } from '@/lib/ogabassey-raw-asset-url';

export function sameVariantImage(a: string | undefined, b: string | undefined) {
  if (a === b) return true;
  if (!a || !b) return false;
  return (
    (unwrapOgabasseyRawAssetUrl(a) ?? a) ===
    (unwrapOgabasseyRawAssetUrl(b) ?? b)
  );
}
