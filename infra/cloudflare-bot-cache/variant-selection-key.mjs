import { FEED_SELECTION_POLICY as policy } from './constants/feed-selection-policy.mjs';

const QUERY =
  /^\?variantId=([a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12})$/;
export function selectionKey(url) {
  const exact = QUERY.exec(url.search)?.[1];
  if (exact) return { id: exact, key: exact };
  // Accept only bounded, unambiguous Google feed URLs. Keep even equivalent
  // SKU selections separate because the document embeds the request query.
  if (
    url.search.length > policy.maxQueryLength ||
    !url.search.startsWith('?variantId=')
  )
    return null;
  const params = url.searchParams;
  if (
    params.size < policy.minParams ||
    params.size > policy.maxParams ||
    `?${params.toString()}` !== url.search
  )
    return null;
  const id = params.get('variantId');
  if (
    !id ||
    !QUERY.test(`?variantId=${id}`) ||
    !/^(new|used|refurbished|open_box)$/.test(params.get('condition') || '')
  )
    return null;
  // The feed always emits variantId, condition, then sorted attributes.
  // Reject permutations before any cache lookup or response validation.
  let previousAxis = '';
  let position = 0;
  for (const [key, value] of params) {
    if (
      !value ||
      value !== value.trim() ||
      value.length > policy.maxValueLength
    )
      return null;
    if (position === 0 && key !== 'variantId') return null;
    if (position === 1 && key !== 'condition') return null;
    if (position >= 2) {
      if (!policy.axes.has(key) || key <= previousAxis) return null;
      previousAxis = key;
    }
    position++;
  }
  return { id, key: `feed-${encodeURIComponent(url.search)}` };
}
