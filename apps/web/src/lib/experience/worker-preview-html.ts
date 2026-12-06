import type { ExperienceContext } from './authorization';
import { serializeBoundedPreviewDocument } from './worker-preview-descriptions';
import type { EmbeddedPreviewCatalog } from './worker-preview-state';

const STATE_MARKER = 'id="__BACI_STOREFRONT_STATE__" type="application/json">';
const SCRIPT_CLOSE = '</' + 'script>';
const SLUG_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

function escapeJsonForInlineScript(value: unknown): string {
  return JSON.stringify(value)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

export async function resolveOwnedMerchantSlug(
  ctx: Pick<ExperienceContext, 'merchantId' | 'supabase'>
): Promise<string> {
  const { data, error } = await ctx.supabase
    .from('merchants')
    .select('slug')
    .eq('id', ctx.merchantId)
    .maybeSingle();
  if (error || typeof data?.slug !== 'string' || !SLUG_RE.test(data.slug)) {
    throw new Error('NOT_FOUND');
  }
  return data.slug;
}

export function normalizeWorkerCssForPreviewVault(
  cssCode: string,
  workerBuildDigest: string,
  reverseAssetAliases?: ReadonlyMap<string, string>
): string {
  const expected = workerBuildDigest.toLowerCase();
  const normalizedPublished = cssCode.replace(
    /\/published\/[a-z0-9-]+\/([a-f0-9]{64})\/assets\/([a-z0-9-]{1,80})(?![a-z0-9-])/gi,
    (full, digest: string, assetId: string) =>
      digest.toLowerCase() === expected
        ? `/assets/${reverseAssetAliases?.get(assetId) ?? assetId}`
        : full
  );
  if (!reverseAssetAliases || reverseAssetAliases.size === 0) {
    return normalizedPublished;
  }
  return normalizedPublished.replace(
    /(?<=["'`(\s=]|^)\/assets\/([a-z0-9-]{1,80})(?![a-z0-9-./])/g,
    (full, assetId: string) => {
      const orig = reverseAssetAliases.get(assetId);
      return orig ? `/assets/${orig}` : full;
    }
  );
}

export function rewriteWorkerPreviewAssetUrls(
  html: string,
  merchantSlug: string,
  workerBuildDigest: string,
  assetEntries: Readonly<Record<string, string>>
): string {
  const expectedSlug = merchantSlug.toLowerCase();
  const expectedDigest = workerBuildDigest.toLowerCase();
  return html.replace(
    /(?<=["'(\s=]|^)(?:\/published\/([a-z0-9-]+)\/([a-f0-9]{64}))?\/assets\/([a-z0-9-]{1,80})(?![a-z0-9-])/gi,
    (
      full,
      slug: string | undefined,
      digest: string | undefined,
      assetId: string
    ) => {
      if (
        (slug && slug.toLowerCase() !== expectedSlug) ||
        (digest && digest.toLowerCase() !== expectedDigest)
      ) {
        return full;
      }
      const target = assetEntries[assetId];
      return target ? new URL(target).href : full;
    }
  );
}

export function injectWorkerPreviewBootstrapState(
  html: string,
  previewCatalog: EmbeddedPreviewCatalog,
  assetEntries: Readonly<Record<string, string>> = {},
  currency?: string
): string {
  const markerIndex = html.indexOf(STATE_MARKER);
  if (markerIndex === -1) return html;
  const contentStart = markerIndex + STATE_MARKER.length;
  const contentEnd = html.indexOf(SCRIPT_CLOSE, contentStart);
  if (contentEnd === -1) return html;
  const rawJson = html.slice(contentStart, contentEnd).trim();
  if (!rawJson) return html;
  const parsed = JSON.parse(rawJson) as Record<string, unknown>;
  const previewAssets = Object.fromEntries(
    Object.entries(assetEntries).map(([id, rawUrl]) => [
      id,
      new URL(rawUrl).href,
    ])
  );
  const sanitizedState: Record<string, unknown> = {
    ...parsed,
    ...(typeof currency === 'string' && currency ? { currency } : {}),
    workerOrigin: null,
    previewCatalog,
    previewAssets,
  };
  return serializeBoundedPreviewDocument(
    html.slice(0, contentStart),
    html.slice(contentEnd),
    sanitizedState,
    escapeJsonForInlineScript
  );
}

export function formatCanonicalVariantLabel(
  attrs: unknown,
  cond: unknown
): string {
  if (attrs && typeof attrs === 'object' && !Array.isArray(attrs)) {
    const parts = Object.entries(attrs as Record<string, unknown>)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([, v]) => (typeof v === 'string' ? v.trim() : ''))
      .filter(Boolean);
    if (parts.length > 0) return parts.join(' / ');
  }
  return (typeof cond === 'string' && cond.trim()) || 'Option';
}

export function extractPrimaryProductImage(
  images: unknown,
  fallbackAlt: string
): { url: string; alt: string } | null {
  if (!Array.isArray(images)) return null;
  for (const elem of images) {
    if (typeof elem === 'string' && elem.trim()) {
      return { url: elem.trim(), alt: fallbackAlt };
    }
    if (elem && typeof elem === 'object' && !Array.isArray(elem)) {
      const rec = elem as Record<string, unknown>;
      const url = typeof rec.url === 'string' ? rec.url.trim() : '';
      if (url) {
        const alt = typeof rec.alt === 'string' ? rec.alt.trim() : '';
        return { url, alt: alt || fallbackAlt };
      }
    }
  }
  return null;
}

export function mapPreviewAssetUrl(
  rawUrl: unknown,
  assetId: unknown,
  assetEntries: Readonly<Record<string, string>>
): string {
  if (typeof assetId === 'string' && assetEntries[assetId]) {
    return new URL(assetEntries[assetId]).href;
  }
  if (typeof rawUrl === 'string' && rawUrl.length > 0) {
    const match = rawUrl.match(/\/assets\/([a-z0-9-]{1,80})$/i);
    if (match?.[1] && assetEntries[match[1]]) {
      return new URL(assetEntries[match[1]]).href;
    }
    return rawUrl;
  }
  return '';
}
