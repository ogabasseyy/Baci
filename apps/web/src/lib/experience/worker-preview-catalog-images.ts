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
  const candidateUrls = new Set<string>();
  const recordUrl = (val: unknown) => {
    if (typeof val === 'string' && /^https?:\/\//i.test(val)) {
      try {
        const u = new URL(val);
        const alreadyVault = Object.values(assetEntries).includes(u.href);
        if (!alreadyVault) candidateUrls.add(val);
      } catch {
        // Ignore malformed image URLs.
      }
    }
  };

  for (const prod of previewCatalog.products) recordUrl(prod.imageUrl);
  const markerIdx = html.indexOf(STATE_MARKER);
  if (markerIdx !== -1) {
    const start = markerIdx + STATE_MARKER.length;
    const end = html.indexOf(SCRIPT_CLOSE, start);
    if (end !== -1) {
      try {
        const parsed = JSON.parse(html.slice(start, end)) as {
          products?: Array<{ imageUrl?: unknown }>;
          productDetail?: { imageUrl?: unknown } | null;
        };
        for (const p of parsed.products ?? []) recordUrl(p?.imageUrl);
        recordUrl(parsed.productDetail?.imageUrl);
      } catch {
        // Ignore malformed state JSON.
      }
    }
  }

  const selectedUrls = [...candidateUrls].slice(0, MAX_CATALOG_PREVIEW_IMAGES);
  if (selectedUrls.length === 0) return html;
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
