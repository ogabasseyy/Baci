import { canonicalizeCommerceVariantAxis } from '@baci/shared/lib/commerce-variant-axis';
import { catalogColorKey } from './catalog-color-key';
import { isRecord } from './chatwoot/product-card-is-record';
export function catalogVariantColor(attributes: unknown) {
  if (!isRecord(attributes)) return;
  const colors = new Set<string>();
  for (const [axis, value] of Object.entries(attributes)) {
    if (canonicalizeCommerceVariantAxis(axis) !== 'color') continue;
    const key = catalogColorKey(value);
    if (!key) continue;
    colors.add(key);
  }
  // null signals an ambiguous selection, undefined a non-colour variant.
  return colors.size > 1 ? null : colors.values().next().value;
}
