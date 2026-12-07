import { createHash } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import {
  type VerifiedWorkerRelease,
  verifiedWorkerReleaseSchema,
} from '@/schemas/experience-worker-release';

export type { VerifiedWorkerRelease };

export interface VerifiedWorkerReleaseIdentity {
  merchantId?: string;
  merchantSlug: string;
  mode: 'composable' | 'full-code';
  claimedRoutes: readonly string[];
  frameAncestorOrigins: readonly string[];
  assetHashes: Readonly<Record<string, string>>;
}

const RELEASE_BANNER_RE = /^\/\*@baci-release:(\{[^\n]*?\})\*\/\n/;

export function extractVerifiedReleaseIdentity(
  release: VerifiedWorkerRelease
): VerifiedWorkerReleaseIdentity | null {
  const match = RELEASE_BANNER_RE.exec(release.workerCode);
  if (!match?.[1]) return null;
  try {
    const parsed = JSON.parse(match[1]) as {
      merchantId?: unknown;
      merchantSlug?: unknown;
      mode?: unknown;
      claimedRoutes?: unknown;
      frameAncestorOrigins?: unknown;
      assetHashes?: unknown;
    };
    if (
      typeof parsed.merchantSlug !== 'string' ||
      !Array.isArray(parsed.claimedRoutes) ||
      !parsed.claimedRoutes.every((r) => typeof r === 'string')
    ) {
      return null;
    }
    const assetHashes: Record<string, string> = {};
    if (
      parsed.assetHashes &&
      typeof parsed.assetHashes === 'object' &&
      !Array.isArray(parsed.assetHashes)
    ) {
      for (const [k, v] of Object.entries(
        parsed.assetHashes as Record<string, unknown>
      )) {
        if (typeof v === 'string' && /^[a-f0-9]{64}$/i.test(v)) {
          assetHashes[k] = v.toLowerCase();
        }
      }
    }
    const frameAncestorOrigins = Array.isArray(parsed.frameAncestorOrigins)
      ? parsed.frameAncestorOrigins.filter(
          (x): x is string => typeof x === 'string' && x.startsWith('https://')
        )
      : ['https://usebaci.com'];
    return {
      ...(typeof parsed.merchantId === 'string'
        ? { merchantId: parsed.merchantId.toLowerCase() }
        : {}),
      merchantSlug: parsed.merchantSlug,
      mode: parsed.mode === 'composable' ? 'composable' : 'full-code',
      claimedRoutes: parsed.claimedRoutes,
      frameAncestorOrigins,
      assetHashes,
    };
  } catch {
    return null;
  }
}

function normalizeRouteShape(rawPath: string): string {
  const trimmed = rawPath.trim();
  if (!trimmed || trimmed === '/') return '/';
  const segs = trimmed
    .replace(/\/{2,}/g, '/')
    .replace(/\/$/, '')
    .slice(1)
    .split('/');
  return `/${segs
    .map((s) =>
      s.startsWith(':') || (s.startsWith('[') && s.endsWith(']')) ? ':*' : s
    )
    .join('/')}`;
}

export function resolveVerifiedClaimedRoutes(
  release: VerifiedWorkerRelease,
  requestedRoutes?: readonly string[]
): readonly string[] {
  const identity = extractVerifiedReleaseIdentity(release);
  if (!identity) {
    throw new Error('WFP_RELEASE_TENANT_MISMATCH');
  }
  if (!requestedRoutes) {
    return identity.claimedRoutes;
  }
  const expected = identity.claimedRoutes.map(normalizeRouteShape).sort();
  const actual = requestedRoutes.map(normalizeRouteShape).sort();
  if (
    expected.length !== actual.length ||
    expected.some((val, idx) => val !== actual[idx])
  ) {
    throw new Error('WFP_RELEASE_ROUTES_MISMATCH');
  }
  return requestedRoutes;
}

const SAFE_DECLARED_ASSET_MIMES = new Set([
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/avif',
  'image/gif',
  'font/woff2',
  'font/woff',
  'text/css',
]);

export function validateDeclaredReleaseAssets(
  declaredAssets:
    | ReadonlyArray<{
        assetId: string;
        bytes: Uint8Array;
        contentType: string;
      }>
    | undefined,
  expectedAssetHashes: Readonly<Record<string, string>>
): Array<{ assetId: string; bytes: Uint8Array; baseMime: string }> {
  const validated: Array<{
    assetId: string;
    bytes: Uint8Array;
    baseMime: string;
  }> = [];
  const seenAssetIds = new Set<string>();
  for (const item of declaredAssets ?? []) {
    if (
      !/^[a-z0-9-]{1,80}$/.test(item.assetId) ||
      seenAssetIds.has(item.assetId)
    ) {
      throw new Error('WFP_INVALID_ASSET_ID');
    }
    seenAssetIds.add(item.assetId);
    const baseMime = item.contentType.split(';')[0]?.trim().toLowerCase() ?? '';
    if (!SAFE_DECLARED_ASSET_MIMES.has(baseMime)) {
      throw new Error('WFP_UNSAFE_ASSET_CONTENT_TYPE');
    }
    const actualSha = createHash('sha256').update(item.bytes).digest('hex');
    if (expectedAssetHashes[item.assetId] !== actualSha) {
      throw new Error('WFP_ASSET_DIGEST_MISMATCH');
    }
    validated.push({ assetId: item.assetId, bytes: item.bytes, baseMime });
  }
  if (Object.keys(expectedAssetHashes).length !== seenAssetIds.size) {
    throw new Error('WFP_ASSET_DIGEST_MISMATCH');
  }
  return validated;
}

const MAX_WORKER_GZIP_BYTES = 1024 * 1024;
const MAX_CLIENT_GZIP_BYTES = 150 * 1024;
const MAX_CSS_RAW_BYTES = 256 * 1024;
const MAX_CSS_GZIP_BYTES = 50 * 1024;

function sha256Chunks(chunks: readonly string[]): string {
  const hash = createHash('sha256');
  for (const chunk of chunks) {
    hash.update(chunk).update('\0');
  }
  return hash.digest('hex');
}

const CLIENT_PATH_PLACEHOLDER = '/_baci/assets/client.__CLIHASH12_.js';
const CSS_PATH_PLACEHOLDER = '/_baci/assets/styles.__CSSHASH12_.css';

/**
 * Validates a compiled zero-binding Worker release and cryptographically rebinds
 * asset hashes and `buildDigest` to the returned code bytes.
 */
export function verifyCompiledWorkerRelease(
  value: unknown
): VerifiedWorkerRelease {
  const parsed = verifiedWorkerReleaseSchema.safeParse(value);
  if (!parsed.success) {
    throw new Error('BUILD_FAILED');
  }
  const release = parsed.data;
  const workerRawBytes = Buffer.byteLength(release.workerCode, 'utf8');
  const clientRawBytes = Buffer.byteLength(release.clientCode, 'utf8');
  const cssRawBytes = Buffer.byteLength(release.cssCode, 'utf8');
  if (
    workerRawBytes + clientRawBytes + cssRawBytes > 16 * 1024 * 1024 ||
    cssRawBytes > MAX_CSS_RAW_BYTES ||
    release.metrics.workerRawBytes !== workerRawBytes ||
    release.metrics.clientRawBytes !== clientRawBytes ||
    release.metrics.cssRawBytes !== cssRawBytes
  ) {
    throw new Error('BUILD_FAILED');
  }
  const workerGzipBytes = gzipSync(
    Buffer.from(release.workerCode, 'utf8')
  ).byteLength;
  const clientGzipBytes = gzipSync(
    Buffer.from(release.clientCode, 'utf8')
  ).byteLength;
  const cssGzipBytes = gzipSync(
    Buffer.from(release.cssCode, 'utf8')
  ).byteLength;
  if (
    workerGzipBytes > MAX_WORKER_GZIP_BYTES ||
    clientGzipBytes > MAX_CLIENT_GZIP_BYTES ||
    cssGzipBytes > MAX_CSS_GZIP_BYTES
  ) {
    throw new Error('BUILD_FAILED');
  }

  const expectedClientPath = `/_baci/assets/client.${sha256Chunks([release.clientCode]).slice(0, 12)}.js`;
  const expectedCssPath = `/_baci/assets/styles.${sha256Chunks([release.cssCode]).slice(0, 12)}.css`;
  if (
    release.assets.clientAssetPath !== expectedClientPath ||
    release.assets.cssAssetPath !== expectedCssPath ||
    !release.workerCode.includes(expectedClientPath) ||
    !release.workerCode.includes(expectedCssPath) ||
    release.workerCode.includes(CLIENT_PATH_PLACEHOLDER) ||
    release.workerCode.includes(CSS_PATH_PLACEHOLDER)
  ) {
    throw new Error('BUILD_FAILED');
  }

  const toDigestTemplate = (code: string) =>
    code.replace(
      /\/published\/([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)\/([a-f0-9]{64})\/assets\//g,
      (full, slug: string, dig: string) =>
        dig === release.buildDigest
          ? `/published/${slug}/__BACI_BUILD_DIGEST__/assets/`
          : full
    );
  const clientTemplateCode = toDigestTemplate(release.clientCode);
  const workerWithCssPlaceholder = toDigestTemplate(
    release.workerCode
  ).replaceAll(release.assets.cssAssetPath, CSS_PATH_PLACEHOLDER);
  const workerTemplateCode =
    clientTemplateCode !== release.clientCode
      ? workerWithCssPlaceholder.replaceAll(
          release.assets.clientAssetPath,
          CLIENT_PATH_PLACEHOLDER
        )
      : workerWithCssPlaceholder;
  const cssTemplate = toDigestTemplate(release.cssCode);
  const recomputedBuildDigest = sha256Chunks([
    release.sourceDigest,
    workerTemplateCode,
    clientTemplateCode,
    cssTemplate,
  ]);
  if (recomputedBuildDigest !== release.buildDigest) {
    throw new Error('BUILD_FAILED');
  }

  return {
    ...release,
    metrics: {
      workerRawBytes,
      workerGzipBytes,
      clientRawBytes,
      clientGzipBytes,
      cssRawBytes,
      cssGzipBytes,
    },
  };
}
