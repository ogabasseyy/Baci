import { OGABASSEY_MERCHANT_ID } from '@/config/ogabassey';
import { describeProductVariants } from '@/lib/describe-product-variants';
import type { FeedVariant } from './feed-types';

interface FeedRow {
  attributes: Record<string, string | number>;
  condition: FeedVariant['condition'];
  description: string;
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
  for (const [description, indices] of groups) {
    if (indices.length < 2) continue;
    const labels = describeProductVariants(
      indices.map((index) => {
        const row = rows[index];
        const condition = row?.condition;
        // The base copy already includes capacities and colour. Keep the
        // same canonical keys as the feed and validate all labels downstream.
        const attributes: Record<string, string> = {};
        for (const [key, value] of Object.entries(row?.attributes ?? {})) {
          if (!['color', 'colour', 'ram', 'storage'].includes(key)) {
            attributes[key] = String(value);
          }
        }
        return {
          attributes,
          condition:
            condition === 'uk_used'
              ? ('used' as const)
              : (condition ?? undefined),
        };
      })
    );
    if (new Set(labels).size < 2) continue;
    indices.forEach((index, i) => {
      const label = labels[i];
      if (label)
        result[index] = `${label} ${description}`
          .slice(0, 4500)
          .replace(/[\uD800-\uDBFF]$/, '')
          .trimEnd();
    });
  }
  return result;
}
