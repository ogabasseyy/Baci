import { COMPARE_DELIMITER } from '@/config/compare-slug';
import { encodeCompareKey } from './encode-compare-key';

// The manifest already stores canonical pairs. Encode just the two anchor
// keys instead of decoding and re-sorting the entire category on every fill.
export function selectRelatedCompareRoutes(
  routes: readonly string[],
  left: string,
  right: string
) {
  const a = encodeCompareKey(left);
  const b = encodeCompareKey(right);
  const prefixA = a + COMPARE_DELIMITER;
  const prefixB = b + COMPARE_DELIMITER;
  const suffixA = COMPARE_DELIMITER + a;
  const suffixB = COMPARE_DELIMITER + b;
  return routes.filter(
    (slug) =>
      slug.startsWith(prefixA) ||
      slug.startsWith(prefixB) ||
      slug.endsWith(suffixA) ||
      slug.endsWith(suffixB)
  );
}
