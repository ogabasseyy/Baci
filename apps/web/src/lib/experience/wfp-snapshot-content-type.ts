import { createHash } from 'node:crypto';

export function buildVersionedPreviewHostLabel(
  merchantSlug: string,
  buildDigest: string
): string {
  const prefix = buildDigest.slice(0, 12).toLowerCase();
  if (merchantSlug.length <= 49) return `${merchantSlug}--${prefix}`;
  const slugHash = createHash('sha256')
    .update(merchantSlug)
    .digest('hex')
    .slice(0, 8);
  const head = merchantSlug.slice(0, 39).replace(/-+$/, '') || 'store';
  return `${head}-${slugHash}--${prefix}`;
}

export function inferR2SnapshotContentType(
  key: string,
  bytes: Uint8Array,
  recordedContentType?: string | null
): string {
  if (recordedContentType?.trim()) return recordedContentType.trim();
  const lower = key.toLowerCase();
  if (lower.endsWith('.js') || lower.endsWith('.mjs'))
    return 'application/javascript; charset=utf-8';
  if (lower.endsWith('.css')) return 'text/css; charset=utf-8';
  if (lower.endsWith('.woff2')) return 'font/woff2';
  if (lower.endsWith('.woff')) return 'font/woff';
  if (lower.endsWith('.svg')) return 'image/svg+xml';
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
  if (lower.endsWith('.webp')) return 'image/webp';
  if (lower.endsWith('.avif')) return 'image/avif';
  if (lower.endsWith('.gif')) return 'image/gif';
  if (lower.endsWith('.json')) return 'application/json; charset=utf-8';
  if (lower.includes('/assets/declared/')) {
    if (
      bytes.length >= 4 &&
      bytes[0] === 0x89 &&
      bytes[1] === 0x50 &&
      bytes[2] === 0x4e &&
      bytes[3] === 0x47
    )
      return 'image/png';
    if (
      bytes.length >= 3 &&
      bytes[0] === 0xff &&
      bytes[1] === 0xd8 &&
      bytes[2] === 0xff
    )
      return 'image/jpeg';
    const head = new TextDecoder().decode(bytes.subarray(0, 64));
    if (head.startsWith('wOF2')) return 'font/woff2';
    if (head.startsWith('wOFF')) return 'font/woff';
    if (head.startsWith('GIF87a') || head.startsWith('GIF89a'))
      return 'image/gif';
    if (head.startsWith('RIFF') && head.slice(8, 12) === 'WEBP')
      return 'image/webp';
    if (head.slice(4, 12) === 'ftypavif') return 'image/avif';
    if (/<svg[\s>]/i.test(head)) return 'image/svg+xml';
    return 'application/octet-stream';
  }
  return 'application/json; charset=utf-8';
}

export async function collectPreviewDigestKeysToRetire(
  normMerchantId: string,
  cleanDigest: string,
  getR2Object?: (key: string) => Promise<Uint8Array | null>,
  recordedContentTypes?: Map<string, string>
): Promise<string[]> {
  const base = `releases/${normMerchantId}/previews/${cleanDigest}`;
  const catalogKey = `${base}/catalog.json`;
  const out: string[] = [];
  if (getR2Object) {
    const catBytes = await getR2Object(catalogKey);
    if (catBytes) {
      try {
        const parsed = JSON.parse(new TextDecoder().decode(catBytes)) as {
          shardCount?: unknown;
        };
        if (
          typeof parsed.shardCount === 'number' &&
          Number.isInteger(parsed.shardCount) &&
          parsed.shardCount > 0 &&
          parsed.shardCount <= 512
        ) {
          for (let i = 0; i < parsed.shardCount; i++) {
            out.push(`${base}/shards/shard-${i}.json`);
          }
        }
      } catch {
        // Proceed to delete catalog.json even if manifest JSON was malformed.
      }
    }
  }
  out.push(catalogKey);
  if (!getR2Object) return out;
  const manifestKey = `${base}/assets-manifest.json`;
  const bytes = await getR2Object(manifestKey);
  if (!bytes) return out;
  const assetPrefix = `${base}/assets/`;
  try {
    const parsed = JSON.parse(new TextDecoder().decode(bytes)) as {
      assetKeys?: unknown;
      assets?: unknown;
    };
    const addAssetKey = (k: unknown, ct?: unknown) => {
      if (
        typeof k === 'string' &&
        k.startsWith(assetPrefix) &&
        !k.includes('..')
      ) {
        if (!out.includes(k)) out.push(k);
        if (recordedContentTypes && typeof ct === 'string' && ct.trim()) {
          recordedContentTypes.set(k, ct.trim());
        }
      }
    };
    if (Array.isArray(parsed.assets)) {
      for (const entry of parsed.assets) {
        if (entry && typeof entry === 'object') {
          const rec = entry as { key?: unknown; contentType?: unknown };
          addAssetKey(rec.key, rec.contentType);
        }
      }
    }
    if (Array.isArray(parsed.assetKeys)) {
      for (const k of parsed.assetKeys) addAssetKey(k);
    }
  } catch {
    // Still retire assets-manifest.json below if manifest JSON was malformed.
  }
  out.push(manifestKey);
  return out;
}

export async function buildPreviewKeysToRetire(
  merchantId: string,
  merchantSlug: string,
  previewBuildDigests?: readonly string[],
  getR2Object?: (key: string) => Promise<Uint8Array | null>,
  recordedContentTypes?: Map<string, string>
): Promise<string[]> {
  const normId = merchantId.toLowerCase();
  const dec = new TextDecoder();
  const grantKey = `routing/previews/merchants/${normId}.json`;
  const digestSet = new Set<string>();
  const addDigest = (raw: unknown) => {
    if (typeof raw === 'string' && /^[a-f0-9]{64}$/i.test(raw))
      digestSet.add(raw.toLowerCase());
  };
  for (const raw of previewBuildDigests ?? []) addDigest(raw);
  let hasGrantIndex = false;
  if (getR2Object) {
    const grantBytes = await getR2Object(grantKey);
    if (grantBytes) {
      hasGrantIndex = true;
      try {
        const parsed = JSON.parse(dec.decode(grantBytes)) as {
          activeDigests?: unknown;
        };
        if (Array.isArray(parsed.activeDigests))
          for (const d of parsed.activeDigests) addDigest(d);
      } catch {
        // Still retire grantKey below even if index JSON was corrupt.
      }
    }
  }
  const keys: string[] = [];
  for (const clean of digestSet) {
    const label = buildVersionedPreviewHostLabel(merchantSlug, clean);
    keys.push(`routing/previews/hosts/${label}.json`);
    keys.push(
      ...(await collectPreviewDigestKeysToRetire(
        normId,
        clean,
        getR2Object,
        recordedContentTypes
      ))
    );
  }
  if (hasGrantIndex) keys.push(grantKey);
  return keys;
}
