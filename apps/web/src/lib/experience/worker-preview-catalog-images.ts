import { createHash } from 'node:crypto';
import { digestBytes } from './manifest-digest';
import type { PreviewFile } from './preview-service';
import {
  type CatalogImageFetcher,
  createPublicPinnedLookup,
  fetchSafePublicCatalogImage,
  isAllowedPublicCatalogImageUrl,
  isPublicGlobalIp,
} from './worker-preview-image-fetcher';
import type { EmbeddedPreviewCatalog } from './worker-preview-state';

export {
  type CatalogImageFetcher,
  createPublicPinnedLookup,
  fetchSafePublicCatalogImage,
  isAllowedPublicCatalogImageUrl,
  isPublicGlobalIp,
};

const MAX_CATALOG_PREVIEW_IMAGES = 24;
const PER_IMAGE_DEADLINE_MS = 2000;
const BATCH_IMAGE_DEADLINE_MS = 3500;
const FETCH_CONCURRENCY = 6;
const TRANSPARENT_PNG_1X1 = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAAC0lEQVQI12NgAAIAAAUAAeImBZsAAAAASUVORK5CYII=',
  'base64'
);
const STATE_MARKER = 'id="__BACI_STOREFRONT_STATE__" type="application/json">';
const SCRIPT_CLOSE = '</' + 'script>';

function escapeRegexLiteral(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function parseSrcsetUrls(rawSrcset: string): string[] {
  const urls: string[] = [];
  const n = rawSrcset.length;
  let i = 0;
  while (i < n) {
    while (i < n && /[\s,]/.test(rawSrcset[i] ?? '')) i++;
    if (i >= n) break;
    const start = i;
    while (i < n && !/\s/.test(rawSrcset[i] ?? '')) i++;
    let url = rawSrcset.slice(start, i);
    if (url.endsWith(',')) {
      url = url.replace(/,+$/, '');
      if (url) urls.push(url);
      continue;
    }
    if (url) urls.push(url);
    let inParens = 0;
    while (i < n) {
      const ch = rawSrcset[i];
      i++;
      if (ch === '(') inParens++;
      else if (ch === ')' && inParens > 0) inParens--;
      else if (ch === ',' && inParens === 0) break;
    }
  }
  return urls;
}

export function replaceCompleteUrlTokens(
  html: string,
  rewrites: ReadonlyMap<string, string>
): string {
  if (rewrites.size === 0) return html;
  const tokenMap = new Map<string, string>();
  for (const [rawUrl, vaultUrl] of rewrites) {
    tokenMap.set(rawUrl, vaultUrl);
    const htmlEscaped = rawUrl.replace(/&/g, '&amp;');
    if (htmlEscaped !== rawUrl) tokenMap.set(htmlEscaped, vaultUrl);
    const jsonEscaped = rawUrl.replace(/&/g, '\\u0026');
    if (jsonEscaped !== rawUrl) tokenMap.set(jsonEscaped, vaultUrl);
  }
  const orderedTokens = [...tokenMap.keys()].sort(
    (a, b) => b.length - a.length
  );
  const pattern = new RegExp(
    `(?:${orderedTokens.map(escapeRegexLiteral).join('|')})(?=["'\`)\\s,<>\\\\]|&quot;|$)`,
    'g'
  );
  return html.replace(pattern, (matched) => tokenMap.get(matched) ?? matched);
}

export async function retainWorkerPreviewCatalogImages(options: {
  html: string;
  previewCatalog: EmbeddedPreviewCatalog;
  assetEntries: Record<string, string>;
  declaredAssetIds: ReadonlySet<string>;
  registerAsset: (file: PreviewFile) => { url: string };
  fetchCatalogImage?: CatalogImageFetcher;
  batchTimeoutMs?: number;
}): Promise<string> {
  const {
    html,
    previewCatalog,
    assetEntries,
    declaredAssetIds,
    registerAsset,
  } = options;
  const fetcher = options.fetchCatalogImage ?? fetchSafePublicCatalogImage;
  const priorityUrls = new Set<string>();
  const secondaryUrls = new Set<string>();
  const normalizeExternalUrl = (val: unknown): string | null => {
    if (typeof val !== 'string' || !/^https?:\/\//i.test(val)) return null;
    try {
      const u = new URL(val);
      return Object.values(assetEntries).includes(u.href) ? null : val;
    } catch {
      return null;
    }
  };
  const recordPriority = (val: unknown) => {
    const norm = normalizeExternalUrl(val);
    if (norm) priorityUrls.add(norm);
  };
  const recordSecondary = (val: unknown) => {
    const norm = normalizeExternalUrl(val);
    if (norm && !priorityUrls.has(norm)) secondaryUrls.add(norm);
  };

  let renderedMarkup = html;
  let stateProducts: Array<{ imageUrl?: unknown }> = [];
  let stateProductDetail: { imageUrl?: unknown } | null = null;
  const markerIdx = html.indexOf(STATE_MARKER);
  if (markerIdx !== -1) {
    const start = markerIdx + STATE_MARKER.length;
    const end = html.indexOf(SCRIPT_CLOSE, start);
    if (end !== -1) {
      renderedMarkup = `${html.slice(0, markerIdx)}${html.slice(end + SCRIPT_CLOSE.length)}`;
      try {
        const parsed = JSON.parse(html.slice(start, end)) as {
          products?: Array<{ imageUrl?: unknown }>;
          productDetail?: { imageUrl?: unknown } | null;
        };
        stateProducts = Array.isArray(parsed.products) ? parsed.products : [];
        stateProductDetail = parsed.productDetail ?? null;
      } catch {
        // Ignore malformed state JSON.
      }
    }
  }

  for (const tagMatch of renderedMarkup.matchAll(/<(?:img|source)\b[^>]*>/gi)) {
    const tag = tagMatch[0];
    const srcMatch = /(?:^|\s)src\s*=\s*(?:"([^"]+)"|'([^']+)')/i.exec(tag);
    const rawSrc = srcMatch?.[1] ?? srcMatch?.[2];
    if (rawSrc) recordPriority(rawSrc.replace(/&amp;/g, '&'));
    const srcsetMatch = /(?:^|\s)srcset\s*=\s*(?:"([^"]+)"|'([^']+)')/i.exec(
      tag
    );
    const rawSrcset = srcsetMatch?.[1] ?? srcsetMatch?.[2];
    if (rawSrcset) {
      for (const token of parseSrcsetUrls(rawSrcset)) {
        recordPriority(token.replace(/&amp;/g, '&'));
      }
    }
  }

  const appearsInMarkup = (url: string) =>
    renderedMarkup.includes(url) ||
    renderedMarkup.includes(url.replace(/&/g, '&amp;'));

  for (const prod of previewCatalog.products) {
    const norm = normalizeExternalUrl(prod.imageUrl);
    if (norm && appearsInMarkup(norm)) priorityUrls.add(norm);
  }
  recordPriority(stateProductDetail?.imageUrl);
  for (const p of stateProducts) recordPriority(p?.imageUrl);
  for (const prod of previewCatalog.products) recordSecondary(prod.imageUrl);

  const orderedUrls = [...priorityUrls, ...secondaryUrls];
  if (orderedUrls.length === 0) return html;
  const selectedUrls = orderedUrls.slice(0, MAX_CATALOG_PREVIEW_IMAGES);
  const overflowUrls = orderedUrls.slice(MAX_CATALOG_PREVIEW_IMAGES);
  const batchDeadlineAt =
    Date.now() + (options.batchTimeoutMs ?? BATCH_IMAGE_DEADLINE_MS);

  const fetchWithDeadline = (rawUrl: string) => {
    const remainingMs = Math.min(
      PER_IMAGE_DEADLINE_MS,
      batchDeadlineAt - Date.now()
    );
    if (remainingMs <= 0) return Promise.resolve(null);
    let timer: ReturnType<typeof setTimeout> | undefined;
    return Promise.race([
      fetcher(rawUrl, remainingMs).catch(() => null),
      new Promise<null>((r) => {
        timer = setTimeout(() => r(null), remainingMs);
      }),
    ]).finally(() => {
      if (timer) clearTimeout(timer);
    });
  };

  const fetchedResults: Array<{
    rawUrl: string;
    fetched: { bytes: Uint8Array; mime: string } | null;
  }> = [];
  for (let i = 0; i < selectedUrls.length; i += FETCH_CONCURRENCY) {
    const chunk = selectedUrls.slice(i, i + FETCH_CONCURRENCY);
    const settled = await Promise.all(
      chunk.map(async (rawUrl) => ({
        rawUrl,
        fetched: await fetchWithDeadline(rawUrl),
      }))
    );
    fetchedResults.push(...settled);
  }

  const rewrites = new Map<string, string>();
  for (const { rawUrl, fetched } of fetchedResults) {
    const hash24 = createHash('sha256')
      .update(rawUrl)
      .digest('hex')
      .slice(0, 24);
    const assetId = `catimg-${hash24}`;
    const bytes = fetched ? Buffer.from(fetched.bytes) : TRANSPARENT_PNG_1X1;
    const mime = fetched?.mime ?? 'image/png';
    const registered = registerAsset({
      path: `assets/${assetId}`,
      mime,
      bytes,
      digest: digestBytes(bytes),
    });
    const vaultUrl = new URL(registered.url).href;
    rewrites.set(rawUrl, vaultUrl);
    assetEntries[assetId] = vaultUrl;
  }

  if (overflowUrls.length > 0) {
    let fallbackAssetId = 'catimg-fallback';
    let fallbackSuffix = 2;
    while (
      declaredAssetIds.has(fallbackAssetId) ||
      Object.hasOwn(assetEntries, fallbackAssetId)
    ) {
      fallbackAssetId = `catimg-fallback-${fallbackSuffix++}`;
    }
    const fallbackRegistered = registerAsset({
      path: `assets/${fallbackAssetId}`,
      mime: 'image/png',
      bytes: TRANSPARENT_PNG_1X1,
      digest: digestBytes(TRANSPARENT_PNG_1X1),
    });
    const fallbackVaultUrl = new URL(fallbackRegistered.url).href;
    assetEntries[fallbackAssetId] = fallbackVaultUrl;
    for (const rawUrl of overflowUrls) {
      const hash24 = createHash('sha256')
        .update(rawUrl)
        .digest('hex')
        .slice(0, 24);
      rewrites.set(rawUrl, fallbackVaultUrl);
      assetEntries[`catimg-${hash24}`] = fallbackVaultUrl;
    }
  }

  for (const prod of previewCatalog.products) {
    const mapped =
      typeof prod.imageUrl === 'string'
        ? rewrites.get(prod.imageUrl)
        : undefined;
    if (mapped) {
      prod.imageUrl = mapped;
      const imgObj =
        prod.image && typeof prod.image === 'object'
          ? (prod.image as { assetId?: unknown })
          : undefined;
      if (
        typeof imgObj?.assetId === 'string' &&
        imgObj.assetId &&
        !declaredAssetIds.has(imgObj.assetId)
      ) {
        assetEntries[imgObj.assetId] = mapped;
      }
    }
  }

  return replaceCompleteUrlTokens(html, rewrites);
}
