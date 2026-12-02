import { PLACEHOLDER_IMAGE } from './image-utils';

/**
 * Self-contained SVG data URI matching `apps/web/public/placeholder.svg`.
 *
 * Rendered by `CdnFormatImage` / `getOgabasseyImageFormatProps` whenever a
 * product card or gallery falls back to any `/placeholder.svg` path (relative
 * or absolute `http(s)` URL with pathname `/placeholder.svg`), eliminating
 * live HTTP 404s on custom domains and avoiding an unnecessary network round-trip.
 */
const PRODUCT_PLACEHOLDER_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" width="600" height="600" viewBox="0 0 600 600" role="img" aria-label="Product image placeholder"><rect width="600" height="600" fill="#f8fafc"/><path d="M178 222h244a24 24 0 0 1 24 24v156a24 24 0 0 1-24 24H178a24 24 0 0 1-24-24V246a24 24 0 0 1 24-24Z" fill="#e2e8f0"/><path d="m191 388 68-78 45 48 38-41 67 71H191Z" fill="#cbd5e1"/><circle cx="382" cy="269" r="28" fill="#94a3b8"/><text x="300" y="474" fill="#64748b" font-family="Arial, sans-serif" font-size="24" text-anchor="middle">No image</text></svg>';

export const PRODUCT_PLACEHOLDER_DATA_URI = `data:image/svg+xml,${encodeURIComponent(PRODUCT_PLACEHOLDER_SVG)}`;

export function isLocalPlaceholderImageSrc(src: unknown): boolean {
  if (typeof src !== 'string') {
    return false;
  }

  const trimmed = src.trim();
  const normalizedPath = trimmed.split(/[?#]/, 1)[0];
  if (normalizedPath === PLACEHOLDER_IMAGE) {
    return true;
  }

  if (trimmed.startsWith('http://') || trimmed.startsWith('https://')) {
    try {
      return new URL(trimmed).pathname === PLACEHOLDER_IMAGE;
    } catch {
      return false;
    }
  }

  return false;
}

export function resolveRenderablePlaceholderSrc<T>(src: T): T | string {
  return isLocalPlaceholderImageSrc(src) ? PRODUCT_PLACEHOLDER_DATA_URI : src;
}
