const QUERY =
  /^\?variantId=([a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12})$/;
const FEED_AXES = new Set([
  'storage',
  'color',
  'color_hex',
  'ram',
  'sim_type',
  'processor',
  'platform',
  'connectivity',
  'screen_size',
  'graphics',
  'display_type',
  'pn',
  'size',
  'os',
  'display',
  'model',
  'gpu',
  'warranty',
  'case_size',
  'resolution',
]);

export function selectionKey(url) {
  const exact = QUERY.exec(url.search)?.[1];
  if (exact) return { id: exact, key: exact };
  // Accept only bounded, unambiguous Google feed URLs. Keep even equivalent
  // SKU selections separate because the document embeds the request query.
  if (url.search.length > 768 || !url.search.startsWith('?variantId='))
    return null;
  const params = url.searchParams;
  if (
    params.size < 3 ||
    params.size > 14 ||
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
  const seen = new Set();
  for (const [key, value] of params) {
    if (
      seen.has(key) ||
      !value.trim() ||
      value.length > 128 ||
      (key !== 'variantId' && key !== 'condition' && !FEED_AXES.has(key))
    )
      return null;
    seen.add(key);
  }
  return { id, key: `feed-${encodeURIComponent(url.search)}` };
}
