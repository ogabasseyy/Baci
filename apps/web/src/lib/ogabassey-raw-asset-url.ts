import { DEFAULT_MEDIA_CDN_ORIGIN } from '@/config/cdn';
import { normalizeOgabasseyCdnImageUrl } from '@/lib/ogabassey-cdn-image-url';

const SAME_ORIGIN_TRANSFORM_PREFIX = '/cdn-image/';
const PRODUCT_IMAGE_PATH_PREFIX = '/core-assets/products/';
const LEGACY_PRODUCT_IMAGE_PATH_PREFIX = '/products/';
const TRANSFORMABLE_IMAGE_EXTENSION_PATTERN = /\.(avif|jpe?g|png|webp)$/i;

function isTransformableOrLegacyAssetPath(pathname: string): boolean {
  return (
    (pathname.startsWith(PRODUCT_IMAGE_PATH_PREFIX) ||
      pathname.startsWith('/core-assets/blog/') ||
      pathname.startsWith(LEGACY_PRODUCT_IMAGE_PATH_PREFIX)) &&
    TRANSFORMABLE_IMAGE_EXTENSION_PATTERN.test(pathname)
  );
}

/**
 * Unwrap an OgaBassey transform URL (either `https://cdn.ogabassey.com/image/...`
 * or same-origin `/cdn-image/...`) into its raw CDN origin asset URL.
 * Same-origin `/cdn-image/` inputs preserve only the allowed `?v=` query parameter.
 */
export function unwrapOgabasseyRawAssetUrl(src: string): string | null {
  if (src.startsWith(SAME_ORIGIN_TRANSFORM_PREFIX)) {
    let parsed: URL;
    try {
      parsed = new URL(src, DEFAULT_MEDIA_CDN_ORIGIN);
    } catch {
      return null;
    }

    if (
      parsed.origin !== DEFAULT_MEDIA_CDN_ORIGIN ||
      !parsed.pathname.startsWith(SAME_ORIGIN_TRANSFORM_PREFIX)
    ) {
      return null;
    }

    const remainder = parsed.pathname.slice(
      SAME_ORIGIN_TRANSFORM_PREFIX.length
    );
    const separatorIndex = remainder.indexOf('/');
    if (separatorIndex <= 0) {
      return null;
    }

    const assetPath = remainder.slice(separatorIndex);
    if (!isTransformableOrLegacyAssetPath(assetPath)) {
      return null;
    }

    const normalizedPath = assetPath.startsWith(
      LEGACY_PRODUCT_IMAGE_PATH_PREFIX
    )
      ? `${PRODUCT_IMAGE_PATH_PREFIX}${assetPath.slice(
          LEGACY_PRODUCT_IMAGE_PATH_PREFIX.length
        )}`
      : assetPath;
    const v = parsed.searchParams.get('v');
    const search = v !== null ? `?v=${encodeURIComponent(v)}` : '';

    return `${DEFAULT_MEDIA_CDN_ORIGIN}${normalizedPath}${search}`;
  }

  let parsed: URL;
  try {
    parsed = new URL(src);
  } catch {
    return null;
  }

  if (
    parsed.origin !== DEFAULT_MEDIA_CDN_ORIGIN ||
    !parsed.pathname.startsWith('/image/')
  ) {
    return null;
  }

  const normalized = normalizeOgabasseyCdnImageUrl(src);
  return normalized !== src ? normalized : null;
}
