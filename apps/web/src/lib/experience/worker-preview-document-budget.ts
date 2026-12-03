export const MAX_PREVIEW_DOCUMENT_BYTES = 3_932_160;
export const MAX_PREVIEW_DESCRIPTION_CHARS = 16384;
const MAX_TOTAL_DESCRIPTION_BYTES = 786432;

export function sliceCleanUtf16(value: string, maxChars: number): string {
  if (maxChars <= 0) return '';
  if (value.length <= maxChars) return value;
  const code = value.charCodeAt(maxChars - 1);
  return value.slice(
    0,
    code >= 0xd800 && code <= 0xdbff ? maxChars - 1 : maxChars
  );
}

export function clampAggregateDescriptions(
  byId: Map<string, Record<string, unknown>>
) {
  const entries = [...byId.values()].filter(
    (p) => typeof p.description === 'string' && p.description.length > 0
  );
  if (entries.length === 0) return;
  for (const p of entries)
    p.description = sliceCleanUtf16(
      p.description as string,
      MAX_PREVIEW_DESCRIPTION_CHARS
    );
  const measure = () =>
    entries.reduce(
      (s, p) => s + Buffer.byteLength(String(p.description ?? ''), 'utf8'),
      0
    );
  let cap = Math.max(
    64,
    Math.floor(MAX_TOTAL_DESCRIPTION_BYTES / entries.length)
  );
  while (measure() > MAX_TOTAL_DESCRIPTION_BYTES && cap >= 64) {
    for (const p of entries)
      p.description = sliceCleanUtf16(p.description as string, cap);
    if (measure() <= MAX_TOTAL_DESCRIPTION_BYTES) break;
    cap = Math.floor(cap / 2);
  }
  if (measure() > MAX_TOTAL_DESCRIPTION_BYTES)
    for (const p of entries) delete p.description;
}

/**
 * Ensures the zero-product fallback document never exceeds MAX_PREVIEW_DOCUMENT_BYTES
 * even when SSR markup or non-product state (categories, facets, route products,
 * or previewAssets) is near the Worker body ceiling.
 */
export function fitPreviewDocumentBaseline(
  build: (state: Record<string, unknown>) => string,
  stateBase: Record<string, unknown>,
  rawCatalog: Record<string, unknown> | undefined,
  totalMatches: number
): string {
  const fits = (doc: string) =>
    Buffer.byteLength(doc, 'utf8') <= MAX_PREVIEW_DOCUMENT_BYTES;

  const compactFacets = { brands: [], conditions: [], totalMatches };
  const candidates: Record<string, unknown>[] = [];

  if (rawCatalog) {
    candidates.push({
      ...stateBase,
      previewCatalog: {
        revision: rawCatalog.revision ?? '0',
        products: [],
        categories: [],
        incomplete: true,
        facets: compactFacets,
      },
    });
    candidates.push({
      ...stateBase,
      ...(Array.isArray(stateBase.products) ? { products: [] } : {}),
      ...(stateBase.facets && typeof stateBase.facets === 'object'
        ? { facets: compactFacets }
        : {}),
      previewCatalog: {
        revision: rawCatalog.revision ?? '0',
        products: [],
        categories: [],
        incomplete: true,
        facets: compactFacets,
      },
    });
  }

  candidates.push({
    ...stateBase,
    ...(Array.isArray(stateBase.products) ? { products: [] } : {}),
    productDetail: null,
    previewAssets: {},
    ...(rawCatalog
      ? {
          previewCatalog: {
            revision: rawCatalog.revision ?? '0',
            products: [],
            incomplete: true,
            facets: compactFacets,
          },
        }
      : {}),
  });

  candidates.push({ workerOrigin: null });

  for (const state of candidates) {
    const doc = build(state);
    if (fits(doc)) return doc;
  }

  throw new Error('BUILD_FAILED');
}
