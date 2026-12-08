export const BACI_DISPATCH_WORKER_SCRIPT = 'baci-storefront-dispatch';

export interface WfpTenantDescriptorPayload {
  merchantId: string;
  merchantSlug: string;
  mode?: 'composable' | 'full-code';
  scriptName: string;
  buildDigest: string;
  previousBuildDigest?: string | null;
  claimedRoutes: readonly string[];
  customDomain?: string | null;
  frameAncestorOrigins?: readonly string[];
  cspAllowlist?: {
    scriptOrigins: readonly string[];
    connectOrigins: readonly string[];
    imgOrigins: readonly string[];
  };
  edgeSwitchedAt?: string | null;
  previewExpiresAt?: string | null;
  requirePublishedState?: boolean;
}

export interface WfpLifecycleBrokerDeps {
  accountId: string;
  saasZoneId?: string;
  cloudflareRouteToken?: string;
  previewToken?: string;
  prodToken?: string;
  brokerAuditToken?: string;
  previewDomain?: string;
  isolatedStoreDomain?: string;
  fetchImpl?: typeof fetch;
  putR2Object: (
    key: string,
    bytes: Uint8Array,
    contentType: string
  ) => Promise<void>;
  putR2ObjectIfMatch?: (
    key: string,
    bytes: Uint8Array,
    contentType: string,
    expectedEtag: string | null
  ) => Promise<boolean>;
  getR2Object?: (key: string) => Promise<Uint8Array | null>;
  getR2ObjectEtag?: (key: string) => Promise<string | null> | string | null;
  getR2ObjectContentType?: (
    key: string
  ) => Promise<string | null> | string | null;
  deleteR2Object?: (key: string) => Promise<void>;
}

interface CfWorkerRouteEntry {
  id: string;
  pattern: string;
  script?: string | null;
}

interface CfRoutesEnvelope<T> {
  success?: boolean;
  errors?: Array<{ code?: number; message?: string }>;
  result?: T;
}

const ZONE_ID_RE = /^[a-f0-9]{32}$/i;

function normalizeDomains(domains: readonly string[] | undefined): string[] {
  return Array.from(
    new Set(
      (domains ?? [])
        .map((d) => d.trim().toLowerCase())
        .filter((d) => d.length > 0 && !d.includes('/'))
    )
  );
}

export function assertCustomDomainRouteTokenReady(options: {
  saasZoneId?: string;
  cloudflareRouteToken?: string;
  prodToken?: string;
  previewToken?: string;
  domains: readonly string[];
}): void {
  if (normalizeDomains(options.domains).length === 0) return;
  const zoneId =
    options.saasZoneId?.trim() ||
    process.env.CLOUDFLARE_SAAS_ZONE_ID?.trim() ||
    '';
  if (!ZONE_ID_RE.test(zoneId)) {
    throw new Error('WFP_CUSTOM_DOMAIN_SAAS_ZONE_REQUIRED');
  }
  const routeToken = options.cloudflareRouteToken?.trim() ?? '';
  if (!routeToken) {
    throw new Error('MISSING_CLOUDFLARE_SAAS_ROUTE_TOKEN');
  }
  if (
    (options.prodToken?.trim() && routeToken === options.prodToken.trim()) ||
    (options.previewToken?.trim() && routeToken === options.previewToken.trim())
  ) {
    throw new Error('WFP_TOKEN_REUSE_FORBIDDEN');
  }
}

async function callCfZoneRoutesApi<T>(options: {
  fetchFn: typeof fetch;
  apiToken: string;
  method: 'GET' | 'POST' | 'PUT' | 'DELETE';
  path: string;
  body?: unknown;
}): Promise<T> {
  const hasBody = options.body !== undefined;
  const res = await options.fetchFn(
    `https://api.cloudflare.com/client/v4${options.path}`,
    {
      method: options.method,
      headers: {
        authorization: `Bearer ${options.apiToken}`,
        ...(hasBody ? { 'content-type': 'application/json' } : {}),
      },
      ...(hasBody ? { body: JSON.stringify(options.body) } : {}),
    }
  );
  const parsed = (await res
    .json()
    .catch(() => null)) as CfRoutesEnvelope<T> | null;
  if (!res.ok || !parsed || parsed.success === false) {
    throw new Error(`WFP_CUSTOM_DOMAIN_ROUTE_${options.method}_FAILED`);
  }
  return parsed.result as T;
}

// Reconciles per-hostname Cloudflare Worker routes (<customDomain>/* ->
// baci-storefront-dispatch) on the usebaci.com Cloudflare for SaaS zone
// (CLOUDFLARE_SAAS_ZONE_ID) without using any zone-wide wildcard catch-all.
export async function reconcileWfpCustomDomainWorkerRoutes(options: {
  saasZoneId?: string;
  apiToken?: string;
  fetchImpl?: typeof fetch;
  attachDomains?: readonly string[];
  detachDomains?: readonly string[];
  dispatchScriptName?: string;
}): Promise<{
  attachedPatterns: string[];
  detachedPatterns: string[];
  rollbackRoutes: () => Promise<void>;
}> {
  const attach = normalizeDomains(options.attachDomains);
  const attachSet = new Set(attach);
  const detach = normalizeDomains(options.detachDomains).filter(
    (d) => !attachSet.has(d)
  );
  if (attach.length === 0 && detach.length === 0) {
    return {
      attachedPatterns: [],
      detachedPatterns: [],
      rollbackRoutes: () => Promise.resolve(),
    };
  }
  assertCustomDomainRouteTokenReady({
    saasZoneId: options.saasZoneId,
    cloudflareRouteToken: options.apiToken,
    domains: [...attach, ...detach],
  });
  const zoneId = (
    options.saasZoneId?.trim() ||
    process.env.CLOUDFLARE_SAAS_ZONE_ID?.trim() ||
    ''
  ).trim();
  const apiToken = (options.apiToken ?? '').trim();
  const fetchFn = options.fetchImpl ?? fetch;
  const script = options.dispatchScriptName ?? BACI_DISPATCH_WORKER_SCRIPT;
  const basePath = `/zones/${zoneId}/workers/routes`;
  const callRoutes = <T>(
    method: 'GET' | 'POST' | 'DELETE',
    path: string,
    body?: unknown
  ) => callCfZoneRoutesApi<T>({ fetchFn, apiToken, method, path, body });
  const existingList = await callRoutes<CfWorkerRouteEntry[]>('GET', basePath);
  const byPattern = new Map<string, CfWorkerRouteEntry>();
  for (const entry of Array.isArray(existingList) ? existingList : []) {
    if (typeof entry?.id === 'string' && typeof entry?.pattern === 'string') {
      byPattern.set(entry.pattern.trim().toLowerCase(), entry);
    }
  }

  const undoSteps: Array<() => Promise<void>> = [];
  const attachedPatterns: string[] = [];
  const detachedPatterns: string[] = [];

  try {
    for (const dom of attach) {
      const pattern = `${dom}/*`;
      const existing = byPattern.get(pattern);
      if (!existing) {
        const created = await callRoutes<{ id?: string }>('POST', basePath, {
          pattern,
          script,
        });
        const createdId = typeof created?.id === 'string' ? created.id : '';
        if (createdId) {
          undoSteps.push(async () => {
            await callRoutes(
              'DELETE',
              `${basePath}/${encodeURIComponent(createdId)}`
            );
          });
        }
      } else if (existing.script !== script) {
        throw new Error('WFP_CUSTOM_DOMAIN_FOREIGN_ROUTE_CONFLICT');
      }
      attachedPatterns.push(pattern);
    }

    for (const dom of detach) {
      const pattern = `${dom}/*`;
      const existing = byPattern.get(pattern);
      if (existing && existing.script === script) {
        await callRoutes(
          'DELETE',
          `${basePath}/${encodeURIComponent(existing.id)}`
        );
        undoSteps.push(async () => {
          await callRoutes('POST', basePath, { pattern, script });
        });
        detachedPatterns.push(pattern);
      }
    }
  } catch (err) {
    for (const undo of [...undoSteps].reverse()) {
      await undo().catch(() => undefined);
    }
    throw err;
  }

  return {
    attachedPatterns,
    detachedPatterns,
    rollbackRoutes: async () => {
      const rollbackErrors: unknown[] = [];
      for (const undo of [...undoSteps].reverse()) {
        try {
          await undo();
        } catch (undoErr) {
          rollbackErrors.push(undoErr);
        }
      }
      if (rollbackErrors.length > 0) {
        throw new Error('WFP_CUSTOM_DOMAIN_ROUTE_ROLLBACK_FAILED', {
          cause: rollbackErrors[0],
        });
      }
    },
  };
}

export async function syncPromotedCustomDomainRoutes(options: {
  saasZoneId?: string;
  apiToken?: string;
  fetchImpl?: typeof fetch;
  effectiveDomains: readonly string[];
  previousR2Domain?: string | null;
  previousR2Domains: readonly string[];
  pendingSupersededDomains: readonly string[];
}): Promise<() => Promise<void>> {
  const superseded = [
    ...(options.previousR2Domain ? [options.previousR2Domain] : []),
    ...options.previousR2Domains,
    ...options.pendingSupersededDomains,
  ].filter((d) => !options.effectiveDomains.includes(d));
  const res = await reconcileWfpCustomDomainWorkerRoutes({
    saasZoneId: options.saasZoneId,
    apiToken: options.apiToken,
    fetchImpl: options.fetchImpl,
    attachDomains: options.effectiveDomains,
    detachDomains: superseded,
  });
  return res.rollbackRoutes;
}

export async function detachRetiredCustomDomainRoutes(options: {
  saasZoneId?: string;
  apiToken?: string;
  fetchImpl?: typeof fetch;
  domainsToRetire: readonly string[];
}): Promise<void> {
  const hasZone = Boolean(
    options.saasZoneId?.trim() || process.env.CLOUDFLARE_SAAS_ZONE_ID?.trim()
  );
  if (options.domainsToRetire.length === 0 || !hasZone) return;
  await reconcileWfpCustomDomainWorkerRoutes({
    saasZoneId: options.saasZoneId,
    apiToken: options.apiToken,
    fetchImpl: options.fetchImpl,
    detachDomains: options.domainsToRetire,
  });
}
