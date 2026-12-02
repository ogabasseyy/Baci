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

  const rewrites = new Map<string, string>();
  for (const rawUrl of [...candidateUrls].slice(
    0,
    MAX_CATALOG_PREVIEW_IMAGES
  )) {
    const hash24 = createHash('sha256')
      .update(rawUrl)
      .digest('hex')
      .slice(0, 24);
    const assetId = `catimg-${hash24}`;
    const fetched = await fetcher(rawUrl).catch(() => null);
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

  if (rewrites.size === 0) return html;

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
