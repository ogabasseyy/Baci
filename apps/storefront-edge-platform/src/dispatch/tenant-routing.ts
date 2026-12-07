import type { EdgeCspAllowlist } from './csp-policy';
import type { HostKind } from './route-waterfall';

const SLUG_PATTERN = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const SCRIPT_NAME_PATTERN = /^[a-z0-9_][a-z0-9-_]{0,62}$/;
const BUILD_DIGEST_PATTERN = /^[a-f0-9]{64}$/;
const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export interface TenantEdgeDescriptor {
  merchantId: string;
  merchantSlug: string;
  mode?: 'composable' | 'full-code';
  scriptName: string;
  buildDigest: string;
  previousBuildDigest?: string | null;
  claimedRoutes: readonly string[];
  customDomain?: string | null;
  frameAncestorOrigins?: readonly string[];
  cspAllowlist?: EdgeCspAllowlist;
  edgeSwitchedAtMs: number | null;
  previewExpiresAtMs?: number | null;
}
export interface ResolvedTenantHost extends TenantEdgeDescriptor {
  hostKind: HostKind;
}
export type StorefrontHostLookup =
  | { hostKind: 'isolated'; slug: string }
  | {
      hostKind: 'preview';
      slug: string;
      previewBuildPrefix: string | null;
      previewHostLabel: string;
    }
  | { hostKind: 'custom-domain'; hostname: string };

export function parseIncomingStorefrontHost(
  rawHost: string,
  domains: {
    isolatedStoreDomain: string;
    previewDomain: string;
  }
): StorefrontHostLookup | null {
  const host = rawHost.trim().toLowerCase().replace(/:\d+$/, '');
  if (!host || host.length > 253) return null;

  const isoSuffix = `.${domains.isolatedStoreDomain.toLowerCase()}`;
  if (host.endsWith(isoSuffix)) {
    const label = host.slice(0, -isoSuffix.length);
    if (
      !label ||
      label.length > 63 ||
      label.includes('.') ||
      !SLUG_PATTERN.test(label)
    ) {
      return null;
    }
    return { hostKind: 'isolated', slug: label };
  }

  const prevSuffix = `.${domains.previewDomain.toLowerCase()}`;
  if (host.endsWith(prevSuffix)) {
    const label = host.slice(0, -prevSuffix.length);
    if (!label || label.length > 63 || label.includes('.')) return null;
    const versioned =
      /^([a-z0-9](?:[a-z0-9-]{0,47}[a-z0-9])?)--([a-f0-9]{12,16})$/.exec(label);
    if (versioned) {
      return {
        hostKind: 'preview',
        slug: versioned[1] ?? '',
        previewBuildPrefix: versioned[2] ?? '',
        previewHostLabel: label,
      };
    }
    if (!SLUG_PATTERN.test(label)) return null;
    return {
      hostKind: 'preview',
      slug: label,
      previewBuildPrefix: null,
      previewHostLabel: label,
    };
  }

  if (
    host === domains.isolatedStoreDomain.toLowerCase() ||
    host === domains.previewDomain.toLowerCase() ||
    !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/.test(
      host
    )
  ) {
    return null;
  }
  return { hostKind: 'custom-domain', hostname: host };
}

export function validateTenantEdgeDescriptor(
  raw: unknown
): TenantEdgeDescriptor | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const rec = raw as Record<string, unknown>;
  const merchantId =
    typeof rec.merchantId === 'string' ? rec.merchantId.trim() : '';
  const merchantSlug =
    typeof rec.merchantSlug === 'string'
      ? rec.merchantSlug.trim().toLowerCase()
      : '';
  const scriptName =
    typeof rec.scriptName === 'string' ? rec.scriptName.trim() : '';
  const buildDigest =
    typeof rec.buildDigest === 'string'
      ? rec.buildDigest.trim().toLowerCase()
      : '';

  if (
    !UUID_PATTERN.test(merchantId) ||
    !SLUG_PATTERN.test(merchantSlug) ||
    !SCRIPT_NAME_PATTERN.test(scriptName) ||
    !BUILD_DIGEST_PATTERN.test(buildDigest)
  ) {
    return null;
  }

  const claimedRoutes = Array.isArray(rec.claimedRoutes)
    ? rec.claimedRoutes.filter(
        (r): r is string => typeof r === 'string' && r.startsWith('/')
      )
    : [];

  const parseTs = (val: unknown): { valid: boolean; ms: number | null } => {
    if (val === undefined || val === null || val === '')
      return { valid: true, ms: null };
    if (typeof val === 'number' && Number.isFinite(val))
      return { valid: true, ms: val };
    if (typeof val === 'string' && val.trim()) {
      const parsed = Date.parse(val);
      if (Number.isFinite(parsed)) return { valid: true, ms: parsed };
    }
    return { valid: false, ms: null };
  };
  const edgeSwitchedAtMs = parseTs(rec.edgeSwitchedAt).ms;
  const previewExpiry = parseTs(rec.previewExpiresAt);
  if (!previewExpiry.valid) return null;

  const rawCsp = rec.cspAllowlist;
  const readStrArr = (v: unknown) =>
    Array.isArray(v)
      ? v.filter((x): x is string => typeof x === 'string')
      : undefined;
  const cspObj =
    rawCsp && typeof rawCsp === 'object' && !Array.isArray(rawCsp)
      ? (rawCsp as Record<string, unknown>)
      : null;
  const cspAllowlist: EdgeCspAllowlist | undefined = cspObj
    ? {
        scriptOrigins: readStrArr(cspObj.scriptOrigins),
        connectOrigins: readStrArr(cspObj.connectOrigins),
        imgOrigins: readStrArr(cspObj.imgOrigins),
      }
    : undefined;

  const customDomain =
    typeof rec.customDomain === 'string' && rec.customDomain.trim()
      ? rec.customDomain.trim().toLowerCase()
      : null;
  const frameAncestorOrigins = Array.isArray(rec.frameAncestorOrigins)
    ? rec.frameAncestorOrigins.filter(
        (x): x is string => typeof x === 'string' && x.startsWith('https://')
      )
    : undefined;

  const rawPrevDigest =
    typeof rec.previousBuildDigest === 'string'
      ? rec.previousBuildDigest.trim().toLowerCase()
      : '';
  const previousBuildDigest = BUILD_DIGEST_PATTERN.test(rawPrevDigest)
    ? rawPrevDigest
    : null;

  return {
    merchantId,
    merchantSlug,
    mode: rec.mode === 'composable' ? 'composable' : 'full-code',
    scriptName,
    buildDigest,
    ...(previousBuildDigest ? { previousBuildDigest } : {}),
    claimedRoutes,
    customDomain,
    frameAncestorOrigins,
    cspAllowlist,
    edgeSwitchedAtMs,
    ...(previewExpiry.ms !== null
      ? { previewExpiresAtMs: previewExpiry.ms }
      : {}),
  };
}

async function expectedPreviewSlugPart(merchantSlug: string): Promise<string> {
  if (merchantSlug.length <= 49) return merchantSlug;
  const digest = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(merchantSlug)
  );
  const hex = Array.from(new Uint8Array(digest).slice(0, 4))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
  const head = merchantSlug.slice(0, 39).replace(/-+$/, '') || 'store';
  return `${head}-${hex}`;
}

export async function verifyDescriptorMatchesHost(
  desc: TenantEdgeDescriptor | null,
  lookup: StorefrontHostLookup
): Promise<TenantEdgeDescriptor | null> {
  if (!desc) return null;
  if (lookup.hostKind === 'isolated') {
    return desc.merchantSlug === lookup.slug ? desc : null;
  }
  if (lookup.hostKind === 'preview') {
    if (
      typeof desc.previewExpiresAtMs === 'number' &&
      Date.now() > desc.previewExpiresAtMs
    ) {
      return null;
    }
    if (lookup.previewBuildPrefix) {
      const expectedSlug = await expectedPreviewSlugPart(desc.merchantSlug);
      return lookup.slug === expectedSlug &&
        desc.buildDigest.startsWith(lookup.previewBuildPrefix)
        ? desc
        : null;
    }
    return desc.merchantSlug === lookup.slug ? desc : null;
  }
  return desc.customDomain === lookup.hostname ? desc : null;
}

export interface DescriptorBucketLike {
  get(key: string): Promise<{ size: number; json(): Promise<unknown> } | null>;
}

async function readDescriptorKey(
  bucket: DescriptorBucketLike,
  key: string
): Promise<TenantEdgeDescriptor | null> {
  const obj = await bucket.get(key);
  if (!obj || obj.size > 65_536) return null;
  try {
    return validateTenantEdgeDescriptor(await obj.json());
  } catch {
    return null;
  }
}

export async function resolveTenantDescriptor(
  env: {
    RELEASE_ASSETS: DescriptorBucketLike;
    TENANT_MANIFEST_JSON?: string;
  },
  lookup: StorefrontHostLookup
): Promise<TenantEdgeDescriptor | null> {
  if (env.TENANT_MANIFEST_JSON) {
    try {
      const parsed = JSON.parse(env.TENANT_MANIFEST_JSON) as Record<
        string,
        unknown
      >;
      const key =
        lookup.hostKind === 'custom-domain' ? lookup.hostname : lookup.slug;
      const rawEntry = parsed[key];
      const normalizedEntry =
        lookup.hostKind === 'custom-domain' &&
        rawEntry &&
        typeof rawEntry === 'object' &&
        !Array.isArray(rawEntry) &&
        (rawEntry as { customDomain?: unknown }).customDomain == null
          ? { ...(rawEntry as Record<string, unknown>), customDomain: key }
          : rawEntry;
      return verifyDescriptorMatchesHost(
        validateTenantEdgeDescriptor(normalizedEntry),
        lookup
      );
    } catch {
      return null;
    }
  }
  if (lookup.hostKind === 'preview') {
    if (!lookup.previewBuildPrefix) return null;
    const prevKey = `routing/previews/hosts/${lookup.previewHostLabel}.json`;
    return verifyDescriptorMatchesHost(
      await readDescriptorKey(env.RELEASE_ASSETS, prevKey),
      lookup
    );
  }
  const r2Key =
    lookup.hostKind === 'custom-domain'
      ? `routing/domains/${lookup.hostname}.json`
      : `routing/slugs/${lookup.slug}.json`;
  const desc = await readDescriptorKey(env.RELEASE_ASSETS, r2Key);
  return verifyDescriptorMatchesHost(desc, lookup);
}
