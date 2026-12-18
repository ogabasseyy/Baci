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
import {
  allocateNonCollidingAssetId,
  parseSrcsetUrls,
  replaceCompleteUrlTokens,
  stripUnretainedImageReferences,
} from './worker-preview-image-tokens';
import type { EmbeddedPreviewCatalog } from './worker-preview-state';

export {
  type CatalogImageFetcher,
  createPublicPinnedLookup,
  fetchSafePublicCatalogImage,
  isAllowedPublicCatalogImageUrl,
  isPublicGlobalIp,
  parseSrcsetUrls,
  replaceCompleteUrlTokens,
};

const MAX_CATALOG_PREVIEW_IMAGES = 24;
const MAX_TOTAL_CATALOG_IMAGE_BYTES = 6 * 1024 * 1024;
const PER_IMAGE_DEADLINE_MS = 2000;
const BATCH_IMAGE_DEADLINE_MS = 3500;
const FETCH_CONCURRENCY = 6;
const TRANSPARENT_PNG_1X1 = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAAC0lEQVQI12NgAAIAAAUAAeImBZsAAAAASUVORK5CYII=',
  'base64'
);
const STATE_MARKER = 'id="__BACI_STOREFRONT_STATE__" type="application/json">';
const SCRIPT_CLOSE = '</' + 'script>';

export async function retainWorkerPreviewCatalogImages(options: {
  html: string;
  previewCatalog: EmbeddedPreviewCatalog;
  assetEntries: Record<string, string>;
  declaredAssetIds: ReadonlySet<string>;
  registerAsset: (file: PreviewFile) => { url: string };
  fetchCatalogImage?: CatalogImageFetcher;
  batchTimeoutMs?: number;
  maxTotalImageBytes?: number;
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
  const declaredVaultUrls = new Set(
    [...declaredAssetIds].flatMap((id) => {
      const val = assetEntries[id];
      return typeof val === 'string' && val ? [val] : [];
    })
  );
  const normalizeExternalUrl = (val: unknown): string | null => {
    if (typeof val !== 'string' || !/^https?:\/\//i.test(val)) return null;
    try {
      const u = new URL(val);
      return declaredVaultUrls.has(u.href) ? null : val;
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

  const maxTotalBytes =
    options.maxTotalImageBytes ?? MAX_TOTAL_CATALOG_IMAGE_BYTES;
  let retainedBytes = 0;
  let sharedPlaceholderUrl: string | null | undefined;
  const getSharedPlaceholderUrl = (): string | null => {
    if (sharedPlaceholderUrl !== undefined) return sharedPlaceholderUrl;
    const fallbackAssetId = allocateNonCollidingAssetId(
      'catimg-fallback',
      declaredAssetIds,
      assetEntries
    );
    try {
      const fallbackRegistered = registerAsset({
        path: `assets/${fallbackAssetId}`,
        mime: 'image/png',
        bytes: TRANSPARENT_PNG_1X1,
        digest: digestBytes(TRANSPARENT_PNG_1X1),
      });
      sharedPlaceholderUrl = new URL(fallbackRegistered.url).href;
      assetEntries[fallbackAssetId] = sharedPlaceholderUrl;
    } catch {
      sharedPlaceholderUrl = null;
    }
    return sharedPlaceholderUrl;
  };

  const rewrites = new Map<string, string>();
  const strippedUrls = new Set<string>();
  for (const { rawUrl, fetched } of fetchedResults) {
    const hash24 = createHash('sha256')
      .update(rawUrl)
      .digest('hex')
      .slice(0, 24);
    const assetId = allocateNonCollidingAssetId(
      `catimg-${hash24}`,
      declaredAssetIds,
      assetEntries
    );
    const fitsBudget =
      fetched !== null &&
      retainedBytes + fetched.bytes.byteLength <= maxTotalBytes;
    let vaultUrl: string | null;
    if (fitsBudget && fetched) {
      const bytes = Buffer.from(fetched.bytes);
      try {
        const registered = registerAsset({
          path: `assets/${assetId}`,
          mime: fetched.mime,
          bytes,
          digest: digestBytes(bytes),
        });
        retainedBytes += bytes.byteLength;
        vaultUrl = new URL(registered.url).href;
      } catch {
        vaultUrl = getSharedPlaceholderUrl();
      }
    } else {
      vaultUrl = getSharedPlaceholderUrl();
    }
    if (vaultUrl) {
      rewrites.set(rawUrl, vaultUrl);
      assetEntries[assetId] = vaultUrl;
    } else {
      strippedUrls.add(rawUrl);
    }
  }

  if (overflowUrls.length > 0) {
    const fallbackVaultUrl = getSharedPlaceholderUrl();
    for (const rawUrl of overflowUrls) {
      if (!fallbackVaultUrl) {
        strippedUrls.add(rawUrl);
        continue;
      }
      const hash24 = createHash('sha256')
        .update(rawUrl)
        .digest('hex')
        .slice(0, 24);
      const overflowId = allocateNonCollidingAssetId(
        `catimg-${hash24}`,
        declaredAssetIds,
        assetEntries
      );
      rewrites.set(rawUrl, fallbackVaultUrl);
      assetEntries[overflowId] = fallbackVaultUrl;
    }
  }

  for (const prod of previewCatalog.products) {
    const rawImg = typeof prod.imageUrl === 'string' ? prod.imageUrl : '';
    const mapped = rawImg ? rewrites.get(rawImg) : undefined;
    const imgObj =
      prod.image && typeof prod.image === 'object'
        ? (prod.image as { assetId?: unknown })
        : undefined;
    const nonDeclaredAid =
      typeof imgObj?.assetId === 'string' &&
      imgObj.assetId &&
      !declaredAssetIds.has(imgObj.assetId)
        ? imgObj.assetId
        : '';
    if (mapped) {
      prod.imageUrl = mapped;
      if (nonDeclaredAid) assetEntries[nonDeclaredAid] = mapped;
    } else if (rawImg && strippedUrls.has(rawImg)) {
      prod.imageUrl = '';
      if (nonDeclaredAid) {
        delete assetEntries[nonDeclaredAid];
        prod.image = null;
      }
    }
  }

  return stripUnretainedImageReferences(
    replaceCompleteUrlTokens(html, rewrites),
    strippedUrls
  );
}
