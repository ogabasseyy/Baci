import type { EdgeCspAllowlist } from './csp-policy';
import type { HostKind } from './route-waterfall';

const SLUG_PATTERN = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const SCRIPT_NAME_PATTERN = /^[a-z0-9_][a-z0-9-_]{0,62}$/;
const BUILD_DIGEST_PATTERN = /^[a-f0-9]{64}$/;
const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const BARE_CUSTOM_HOSTNAME_PATTERN =
  /^(?=.{1,253}$)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/;
const IPV4_LITERAL_PATTERN = /^\d+(?:\.\d+){3}$/;

function parseBareCustomHostname(raw: unknown): {
  valid: boolean;
  host: string | null;
} {
  if (raw === undefined || raw === null || raw === '') {
    return { valid: true, host: null };
  }
  if (typeof raw !== 'string') return { valid: false, host: null };
  const host = raw.trim().toLowerCase();
  if (
    !host ||
    !BARE_CUSTOM_HOSTNAME_PATTERN.test(host) ||
    IPV4_LITERAL_PATTERN.test(host)
  ) {
    return { valid: false, host: null };
  }
  return { valid: true, host };
}

export interface TenantEdgeDescriptor {
  merchantId: string;
  merchantSlug: string;
  mode?: 'composable' | 'full-code';
  scriptName: string;
  buildDigest: string;
  previousBuildDigest?: string | null;
  claimedRoutes: readonly string[];
  customDomain?: string | null;
  activeDomains?: readonly string[];
  requiresSlugPointer?: boolean;
  frameAncestorOrigins?: readonly string[];
  cspAllowlist?: EdgeCspAllowlist;
  edgeSwitchedAtMs: number | null;
  previewExpiresAtMs?: number | null;
  requirePublishedState?: boolean;
}
export interface ResolvedTenantHost extends TenantEdgeDescriptor {
  hostKind: HostKind;
}
export type StorefrontHostLookup =
  | { hostKind: 'isolated'; slug: string }
  | {
      hostKind: 'preview';
      slug: string;
      previewBuildPrefix: string;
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
    if (!versioned) return null;
    return {
      hostKind: 'preview',
      slug: versioned[1] ?? '',
      previewBuildPrefix: versioned[2] ?? '',
      previewHostLabel: label,
    };
  }

  if (
    host === domains.isolatedStoreDomain.toLowerCase() ||
    host === domains.previewDomain.toLowerCase() ||
    !BARE_CUSTOM_HOSTNAME_PATTERN.test(host) ||
    IPV4_LITERAL_PATTERN.test(host)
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
  const trimmedStr = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
  const merchantId = trimmedStr(rec.merchantId);
  const merchantSlug = trimmedStr(rec.merchantSlug).toLowerCase();
  const scriptName = trimmedStr(rec.scriptName);
  const buildDigest = trimmedStr(rec.buildDigest).toLowerCase();

  if (
    !UUID_PATTERN.test(merchantId) ||
    !SLUG_PATTERN.test(merchantSlug) ||
    !SCRIPT_NAME_PATTERN.test(scriptName) ||
    !BUILD_DIGEST_PATTERN.test(buildDigest)
  )
    return null;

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
  const edgeSwitched = parseTs(rec.edgeSwitchedAt);
  const previewExpiry = parseTs(rec.previewExpiresAt);
  if (!edgeSwitched.valid || !previewExpiry.valid) return null;
  const edgeSwitchedAtMs = edgeSwitched.ms;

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

  const parsedCustomDomain = parseBareCustomHostname(rec.customDomain);
  if (!parsedCustomDomain.valid) return null;
  const customDomain = parsedCustomDomain.host;
  let activeDomains: string[] | undefined;
  if (rec.activeDomains !== undefined) {
    if (!Array.isArray(rec.activeDomains)) return null;
    activeDomains = [];
    for (const item of rec.activeDomains) {
      const parsedItem = parseBareCustomHostname(item);
      if (!parsedItem.valid || !parsedItem.host) return null;
      activeDomains.push(parsedItem.host);
    }
  }
  const requiresSlugPointer = rec.requiresSlugPointer === true;
  const frameAncestorOrigins = Array.isArray(rec.frameAncestorOrigins)
    ? rec.frameAncestorOrigins.filter(
        (x): x is string => typeof x === 'string' && x.startsWith('https://')
      )
    : undefined;
  const rawPrev =
    typeof rec.previousBuildDigest === 'string'
      ? rec.previousBuildDigest.trim().toLowerCase()
      : '';
  const previousBuildDigest = BUILD_DIGEST_PATTERN.test(rawPrev)
    ? rawPrev
    : null;
  if (
    rec.requirePublishedState !== undefined &&
    typeof rec.requirePublishedState !== 'boolean'
  ) {
    return null;
  }
  if (
    typeof rec.requirePublishedState === 'boolean' &&
    previewExpiry.ms === null
  ) {
    return null;
  }

  return {
    merchantId,
    merchantSlug,
    mode: rec.mode === 'composable' ? 'composable' : 'full-code',
    scriptName,
    buildDigest,
    ...(previousBuildDigest ? { previousBuildDigest } : {}),
    claimedRoutes,
    customDomain,
    ...(activeDomains ? { activeDomains } : {}),
    ...(requiresSlugPointer ? { requiresSlugPointer: true } : {}),
    frameAncestorOrigins,
    cspAllowlist,
    edgeSwitchedAtMs,
    ...(previewExpiry.ms !== null
      ? { previewExpiresAtMs: previewExpiry.ms }
      : {}),
    ...(typeof rec.requirePublishedState === 'boolean'
      ? { requirePublishedState: rec.requirePublishedState }
      : {}),
  };
}

export async function deriveExpectedTenantWorkerScriptName(
  merchantId: string,
  buildDigest: string
): Promise<string> {
  const digest = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(merchantId.trim().toLowerCase())
  );
  const merchantHash = Array.from(new Uint8Array(digest).slice(0, 6))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
  return `sf_${merchantHash}_${buildDigest.trim().toLowerCase().slice(0, 32)}`;
}

export async function expectedPreviewSlugPart(
  merchantSlug: string
): Promise<string> {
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
  const expectedScript = await deriveExpectedTenantWorkerScriptName(
    desc.merchantId,
    desc.buildDigest
  );
  if (desc.scriptName !== expectedScript) return null;
  if (lookup.hostKind === 'isolated') {
    return desc.merchantSlug === lookup.slug ? desc : null;
  }
  if (lookup.hostKind === 'preview') {
    if (typeof desc.requirePublishedState !== 'boolean') {
      return null;
    }
    if (
      typeof desc.previewExpiresAtMs !== 'number' ||
      !Number.isFinite(desc.previewExpiresAtMs) ||
      Date.now() > desc.previewExpiresAtMs
    ) {
      return null;
    }
    const expectedSlug = await expectedPreviewSlugPart(desc.merchantSlug);
    return lookup.slug === expectedSlug &&
      desc.buildDigest.startsWith(lookup.previewBuildPrefix)
      ? desc
      : null;
  }
  return desc.customDomain === lookup.hostname ? desc : null;
}

export {
  type DescriptorBucketLike,
  resolveTenantDescriptor,
} from './tenant-descriptor-store';
