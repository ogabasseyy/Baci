import { createHash } from 'node:crypto';
import { lookup } from 'node:dns';
import { request as httpsRequest } from 'node:https';
import { isIP } from 'node:net';
import { digestBytes } from './manifest-digest';
import type { PreviewFile } from './preview-service';
import type { EmbeddedPreviewCatalog } from './worker-preview-state';

const MAX_CATALOG_PREVIEW_IMAGES = 24;
const MAX_CATALOG_IMAGE_BYTES = 1048576;
const IMAGE_FETCH_TIMEOUT_MS = 2000;
const ALLOWED_IMAGE_MIMES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/avif',
  'image/gif',
]);
const TRANSPARENT_PNG_1X1 = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAAC0lEQVQI12NgAAIAAAUAAeImBZsAAAAASUVORK5CYII=',
  'base64'
);
const STATE_MARKER = 'id="__BACI_STOREFRONT_STATE__" type="application/json">';
const SCRIPT_CLOSE = '</' + 'script>';

export type CatalogImageFetcher = (
  url: string
) => Promise<{ bytes: Uint8Array; mime: string } | null>;

export function isPublicGlobalIp(address: string): boolean {
  const family = isIP(address);
  if (family === 4) {
    const octets = address.split('.').map(Number);
    const [a = -1, b = -1, c = -1] = octets;
    if (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 0 && (c === 0 || c === 2)) ||
      (a === 192 && b === 168) ||
      (a === 198 && (b === 18 || b === 19 || (b === 51 && c === 100))) ||
      (a === 203 && b === 0 && c === 113) ||
      a >= 224
    ) {
      return false;
    }
    return true;
  }
  if (family === 6) {
    const norm = address.toLowerCase();
    if (
      norm === '::' ||
      norm === '::1' ||
      norm.startsWith('fc') ||
      norm.startsWith('fd') ||
      /^fe[89ab]/.test(norm) ||
      norm.startsWith('ff') ||
      norm.startsWith('2001:db8:') ||
      norm.startsWith('100::')
    ) {
      return false;
    }
    if (norm.startsWith('::ffff:')) {
      const tail = norm.slice(7);
      if (isIP(tail) === 4) return isPublicGlobalIp(tail);
      return false;
    }
    return true;
  }
  return false;
}

export function isAllowedPublicCatalogImageUrl(rawUrl: string): URL | null {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return null;
  }
  if (
    parsed.protocol !== 'https:' ||
    parsed.username !== '' ||
    parsed.password !== '' ||
    (parsed.port !== '' && parsed.port !== '443')
  ) {
    return null;
  }
  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (
    !host ||
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    isIP(host) !== 0
  ) {
    return null;
  }
  return parsed;
}

export function fetchSafePublicCatalogImage(
  rawUrl: string
): Promise<{ bytes: Uint8Array; mime: string } | null> {
  const parsed = isAllowedPublicCatalogImageUrl(rawUrl);
  if (!parsed) return Promise.resolve(null);
  return new Promise((resolve) => {
    let settled = false;
    const finish = (val: { bytes: Uint8Array; mime: string } | null) => {
      if (!settled) {
        settled = true;
        resolve(val);
      }
    };
    const req = httpsRequest(
      {
        protocol: 'https:',
        hostname: parsed.hostname,
        port: 443,
        path: `${parsed.pathname}${parsed.search}`,
        method: 'GET',
        headers: { accept: 'image/avif,image/webp,image/png,image/jpeg,*/*' },
        timeout: IMAGE_FETCH_TIMEOUT_MS,
        lookup(hostname, _opts, cb) {
          lookup(hostname, { all: true }, (err, addresses) => {
            if (err || !addresses || addresses.length === 0) {
              cb(err ?? new Error('DNS_FAILED'), '', 4);
              return;
            }
            const list = Array.isArray(addresses) ? addresses : [addresses];
            if (!list.every((entry) => isPublicGlobalIp(entry.address))) {
              cb(new Error('BLOCKED_PRIVATE_IP'), '', 4);
              return;
            }
            const chosen = list[0];
            if (!chosen) {
              cb(new Error('DNS_EMPTY'), '', 4);
              return;
            }
            cb(null, chosen.address, chosen.family);
          });
        },
      },
      (res) => {
        const mime = (res.headers['content-type'] ?? '')
          .split(';')[0]
          ?.trim()
          .toLowerCase();
        if (res.statusCode !== 200 || !mime || !ALLOWED_IMAGE_MIMES.has(mime)) {
          res.resume();
          finish(null);
          return;
        }
        const chunks: Buffer[] = [];
        let total = 0;
        res.on('data', (chunk: Buffer) => {
          total += chunk.length;
          if (total > MAX_CATALOG_IMAGE_BYTES) {
            req.destroy();
            finish(null);
            return;
          }
          chunks.push(chunk);
        });
        res.on('end', () => finish({ bytes: Buffer.concat(chunks), mime }));
        res.on('error', () => finish(null));
      }
    );
    req.on('timeout', () => {
      req.destroy();
      finish(null);
    });
    req.on('error', () => finish(null));
    req.end();
  });
}

function escapeHtmlAttrAmpersands(url: string): string {
  return url.replace(/&/g, '&amp;');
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

  let out = html;
  for (const [rawUrl, vaultUrl] of rewrites) {
    out = out.replaceAll(rawUrl, vaultUrl);
    const escaped = escapeHtmlAttrAmpersands(rawUrl);
    if (escaped !== rawUrl) out = out.replaceAll(escaped, vaultUrl);
    const jsonEscaped = rawUrl.replace(/&/g, '\\u0026');
    if (jsonEscaped !== rawUrl) out = out.replaceAll(jsonEscaped, vaultUrl);
  }
  return out;
}
