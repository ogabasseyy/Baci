import { OGABASSEY_MERCHANT_ID } from '@/config/ogabassey';
import { describeProductVariants } from '@/lib/describe-product-variants';
import { isUnsupportedSpecValue } from '@/lib/storefront-specs/is-unsupported-spec-value';
import type { FeedVariant } from './feed-types';

interface FeedRow {
  attributes: Record<string, string | number>;
  condition: FeedVariant['condition'];
  description: string;
}

function optionLabelInput(row: FeedRow, includeDetails: boolean) {
  const attributes: Record<string, string> = {};
  const seen = new Set<string>();
  for (const [source, value] of Object.entries(row.attributes)) {
    const key =
      source === 'memory'
        ? 'ram'
        : ['storage_capacity', 'rom'].includes(source)
          ? 'storage'
          : source;
    const text = String(value);
    if (['color', 'colour', 'ram', 'storage'].includes(key)) {
      if (!includeDetails || seen.has(key) || isUnsupportedSpecValue(text))
        continue;
      // Do not replace a decorated first value with a contradictory alias.
      seen.add(key);
      // Never rescue a capacity prefix from a rejected supplier measurement.
      if (
        key === 'ram' &&
        !/^[1-9]\d{0,3} ?(?:MB|GB|TB)(?: (?:RAM|(?:LP)?DDR[2-6]X?))?$/i.test(
          text
        )
      )
        continue;
      if (
        key === 'storage' &&
        !/^[1-9]\d{0,3} ?(?:MB|GB|TB)(?: (?:SSD|HDD|NVMe|PCIe|eMMC|UFS))?$/i.test(
          text
        )
      )
        continue;
    }
    attributes[key] = text;
  }
  return {
    attributes,
    condition:
      row.condition === 'uk_used'
        ? ('used' as const)
        : (row.condition ?? undefined),
  };
}

// Group only emitted siblings. A missing image must not change another SKU's text.
export function distinguishFeedDescriptions(
  merchantId: string | undefined,
  rows: readonly FeedRow[]
) {
  const result = rows.map((row) => row.description);
  if (merchantId !== OGABASSEY_MERCHANT_ID || rows.length < 2) return result;
  const groups = new Map<string, number[]>();
  rows.forEach(({ description }, index) => {
    const group = groups.get(description);
    if (group) group.push(index);
    else groups.set(description, [index]);
  });
  const occupied = new Set(groups.keys());
  for (const [description, indices] of groups) {
    if (indices.length < 2) continue;
    const family = indices.flatMap((index) => rows[index] ?? []);
    // Prefer compact labels. Category rules sometimes omit a capacity
    // from the base copy, so retry with all supported details if necessary.
    for (const includeDetails of [false, true]) {
      const labels = describeProductVariants(
        family.map((row) => optionLabelInput(row, includeDetails))
      );
      if (
        labels.some((label) => !label) ||
        new Set(labels).size !== indices.length
      )
        continue;
      const next = labels.map((label) =>
        `${label} ${description}`
          .slice(0, 4500)
          .replace(/[\uD800-\uDBFF]$/, '')
          .trimEnd()
      );
      if (
        new Set(next).size !== indices.length ||
        next.some((text) => occupied.has(text))
      )
        continue;
      next.forEach((text, i) => {
        const index = indices[i];
        if (index !== undefined) result[index] = text;
        occupied.add(text);
      });
      break;
    }
  }
  return result;
}
