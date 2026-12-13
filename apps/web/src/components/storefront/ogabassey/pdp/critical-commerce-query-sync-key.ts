import type { OgabasseyPdpCriticalQuerySelectionSync } from './critical-commerce-state-context.client';

/**
 * Serializes PDP query-sync inputs into a stable identity key so the
 * synchronizer only triggers when route offer or variant parameters change.
 */
export function buildCriticalQuerySyncKey(
  selection: OgabasseyPdpCriticalQuerySelectionSync
): string {
  const sortedAttributes = Object.entries(
    selection.initialVariantSelection?.attributes ?? {}
  ).sort(([leftKey], [rightKey]) =>
    leftKey < rightKey ? -1 : leftKey > rightKey ? 1 : 0
  );

  return JSON.stringify({
    attributes: sortedAttributes,
    canonicalReset: Boolean(selection.canonicalReset),
    condition: selection.initialVariantSelection?.condition ?? null,
    initialOfferId: selection.initialOfferId ?? null,
    routeOfferMissing: Boolean(selection.routeOfferMissing),
    variantId: selection.initialVariantSelection?.variantId ?? null,
  });
}
