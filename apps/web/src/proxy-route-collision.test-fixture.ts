import { readdirSync } from 'node:fs';
import path from 'node:path';

/**
 * Every live first URL segment under `(storefront)/[slug]`, read from the real
 * route tree at test time. Route groups are URL-transparent so the first REAL
 * segment is whatever sits beneath them; a dynamic segment in FIRST position is
 * per-merchant data that cannot be enumerated (documented accepted tradeoff in
 * proxy.ts), so that subtree is skipped — deeper dynamic segments simply inherit
 * the first segment already found.
 */
export function collectLiveFirstSegments(
  dir: string,
  inheritedSegment: string | null
): string[] {
  const found: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      const isRouteGroup =
        entry.name.startsWith('(') && entry.name.endsWith(')');
      const isDynamic = entry.name.startsWith('[');
      if (isDynamic && inheritedSegment === null) {
        continue;
      }
      const segment = isRouteGroup
        ? inheritedSegment
        : (inheritedSegment ?? entry.name);
      found.push(
        ...collectLiveFirstSegments(path.join(dir, entry.name), segment)
      );
    } else if (
      inheritedSegment &&
      (entry.name === 'page.tsx' || entry.name === 'route.ts')
    ) {
      found.push(inheritedSegment);
    }
  }
  return found;
}

export const EXACT_LIVE_PAGE_SEGMENTS = new Set([
  'app',
  'black-friday',
  'gift-cards',
  'santa-savings',
  'unlock-orders',
]);
