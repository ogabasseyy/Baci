import { mergeBaciR2LifecycleRules } from './r2-preview-lifecycle-rules.ts';

export const BACI_WFP_NAMESPACES = [
  'baci-storefront-preview',
  'baci-storefront-prod',
] as const;

export const BACI_RELEASES_R2_BUCKET = 'baci-storefront-releases';

export const BACI_REQUIRED_EDGE_ZONES = [
  'mybaci.store',
  'baci-preview.com',
  'usebaci.com',
] as const;

export const BACI_SAAS_CUSTOM_HOSTNAME_ZONE = 'usebaci.com';
export const BACI_SAAS_FALLBACK_ORIGIN = 'customers.usebaci.com';

export interface ProvisionCloudflareResult {
  accountId: string;
  r2Bucket: 'exists' | 'created';
  namespaces: Record<
    (typeof BACI_WFP_NAMESPACES)[number],
    'exists' | 'created'
  >;
  verifiedZones: readonly string[];
  saasFallbackOrigin: string;
}

interface CfEnvelope<T> {
  success: boolean;
  errors?: Array<{ code: number; message: string }>;
  result?: T;
}

export async function provisionStorefrontEdgeResources(options: {
  accountId: string;
  apiToken: string;
  fetchImpl?: typeof fetch;
}): Promise<ProvisionCloudflareResult> {
  const { accountId, apiToken, fetchImpl = fetch } = options;
  if (!/^[a-f0-9]{32}$/i.test(accountId)) {
    throw new Error('Invalid 32-char hex Cloudflare accountId');
  }
  if (!apiToken.trim()) {
    throw new Error('Missing CLOUDFLARE_API_TOKEN');
  }

  const cfRequest = async <T>(
    method: 'GET' | 'POST' | 'PUT',
    path: string,
    body?: unknown
  ): Promise<T> => {
    const res = await fetchImpl(`https://api.cloudflare.com/client/v4${path}`, {
      method,
      headers: {
        authorization: `Bearer ${apiToken}`,
        ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    const parsed = (await res.json()) as CfEnvelope<T>;
    if (!res.ok || !parsed.success) {
      const firstErr = parsed.errors?.[0];
      if (firstErr?.code === 10121) {
        throw new Error(
          `[WFP_SUBSCRIPTION_REQUIRED] Enable Workers for Platforms on account ${accountId}: https://dash.cloudflare.com/${accountId}/workers-for-platforms`
        );
      }
      throw new Error(
        `Cloudflare API ${method} ${path} failed (${res.status}): ${firstErr?.message ?? 'unknown error'}`
      );
    }
    return parsed.result as T;
  };

  const checkBucketExists = async (): Promise<boolean> => {
    const bucketPath = `/accounts/${accountId}/r2/buckets/${BACI_RELEASES_R2_BUCKET}`;
    const res = await fetchImpl(
      `https://api.cloudflare.com/client/v4${bucketPath}`,
      { headers: { authorization: `Bearer ${apiToken}` } }
    );
    const parsed = (await res.json()) as CfEnvelope<unknown>;
    if (res.ok && parsed.success) return true;
    const firstErr = parsed.errors?.[0];
    if (res.status === 404 && firstErr?.code === 10006) return false;
    if (firstErr?.code === 10121) {
      throw new Error(
        `[WFP_SUBSCRIPTION_REQUIRED] Enable Workers for Platforms on account ${accountId}: https://dash.cloudflare.com/${accountId}/workers-for-platforms`
      );
    }
    throw new Error(
      `Cloudflare API GET ${bucketPath} failed (${res.status}): ${firstErr?.message ?? 'unknown error'}`
    );
  };

  const hasBucket = await checkBucketExists();
  if (!hasBucket) {
    await cfRequest('POST', `/accounts/${accountId}/r2/buckets`, {
      name: BACI_RELEASES_R2_BUCKET,
      storageClass: 'Standard',
    });
  }
  const lifecyclePath = `/accounts/${accountId}/r2/buckets/${BACI_RELEASES_R2_BUCKET}/lifecycle`;
  const currentLifecycle = await cfRequest<{
    rules?: Array<Record<string, unknown>>;
  }>('GET', lifecyclePath);
  await cfRequest('PUT', lifecyclePath, {
    rules: mergeBaciR2LifecycleRules(currentLifecycle?.rules),
  });

  const existingNs = await cfRequest<
    Array<{
      namespace_name?: string;
      name?: string;
      trusted_workers?: boolean;
    }>
  >('GET', `/accounts/${accountId}/workers/dispatch/namespaces`);
  const existingByName = new Map<string, { trusted_workers?: boolean }>();
  for (const n of existingNs ?? []) {
    const resolved = n.namespace_name ?? n.name;
    if (typeof resolved === 'string') {
      existingByName.set(resolved, n);
    }
  }

  const assertUntrustedNamespace = (
    nsName: string,
    meta: { trusted_workers?: boolean } | undefined
  ) => {
    if (meta?.trusted_workers !== false) {
      throw new Error(
        `[WFP_TRUSTED_NAMESPACE_FORBIDDEN] Dispatch namespace "${nsName}" must explicitly report trusted_workers=false (received ${String(meta?.trusted_workers)}); merchant Workers require untrusted isolation`
      );
    }
  };

  const namespaces = {} as Record<
    (typeof BACI_WFP_NAMESPACES)[number],
    'exists' | 'created'
  >;
  for (const nsName of BACI_WFP_NAMESPACES) {
    if (existingByName.has(nsName)) {
      const listMeta = existingByName.get(nsName);
      const verifiedMeta =
        typeof listMeta?.trusted_workers === 'boolean'
          ? listMeta
          : await cfRequest<{ trusted_workers?: boolean }>(
              'GET',
              `/accounts/${accountId}/workers/dispatch/namespaces/${encodeURIComponent(nsName)}`
            );
      assertUntrustedNamespace(nsName, verifiedMeta);
      namespaces[nsName] = 'exists';
    } else {
      // Untrusted execution mode isolates Cache API and hides request.cf across tenant Workers.
      const nsPath = `/accounts/${accountId}/workers/dispatch/namespaces`;
      const nsRes = await fetchImpl(
        `https://api.cloudflare.com/client/v4${nsPath}`,
        {
          method: 'POST',
          headers: {
            authorization: `Bearer ${apiToken}`,
            'content-type': 'application/json',
          },
          body: JSON.stringify({ name: nsName, trusted_workers: false }),
        }
      );
      const nsParsed = (await nsRes.json()) as CfEnvelope<{
        trusted_workers?: boolean;
      }>;
      const firstErr = nsParsed.errors?.[0];
      if (nsRes.status === 409 || firstErr?.code === 10026) {
        const fetched = await cfRequest<{ trusted_workers?: boolean }>(
          'GET',
          `/accounts/${accountId}/workers/dispatch/namespaces/${encodeURIComponent(nsName)}`
        );
        assertUntrustedNamespace(nsName, fetched);
        namespaces[nsName] = 'exists';
      } else if (!nsRes.ok || !nsParsed.success) {
        if (firstErr?.code === 10121) {
          throw new Error(
            `[WFP_SUBSCRIPTION_REQUIRED] Enable Workers for Platforms on account ${accountId}: https://dash.cloudflare.com/${accountId}/workers-for-platforms`
          );
        }
        throw new Error(
          `Cloudflare API POST ${nsPath} failed (${nsRes.status}): ${firstErr?.message ?? 'unknown error'}`
        );
      } else {
        namespaces[nsName] = 'created';
      }
    }
  }

  const verifiedZones: string[] = [];
  let saasZoneId = '';
  for (const zoneName of BACI_REQUIRED_EDGE_ZONES) {
    const zones = await cfRequest<
      Array<{ id?: string; name?: string; status?: string }>
    >(
      'GET',
      `/zones?account.id=${accountId}&name=${encodeURIComponent(zoneName)}&status=active&per_page=50`
    );
    const matched = (zones ?? []).find(
      (z) => z.name === zoneName && z.status === 'active'
    );
    if (!matched) {
      throw new Error(
        `[EDGE_ZONES_REQUIRED] Active Cloudflare zone "${zoneName}" is required on account ${accountId} before attaching baci-storefront-dispatch routes`
      );
    }
    if (zoneName === BACI_SAAS_CUSTOM_HOSTNAME_ZONE && matched.id) {
      saasZoneId = matched.id;
    }
    verifiedZones.push(zoneName);
  }

  let saasFallbackOrigin = BACI_SAAS_FALLBACK_ORIGIN;
  if (saasZoneId) {
    const fb = await cfRequest<{ origin?: string; status?: string }>(
      'GET',
      `/zones/${encodeURIComponent(saasZoneId)}/custom_hostnames/fallback_origin`
    );
    if (
      !fb?.origin ||
      fb.origin.trim().toLowerCase() !== BACI_SAAS_FALLBACK_ORIGIN ||
      (fb.status && fb.status !== 'active')
    ) {
      throw new Error(
        `[SAAS_FALLBACK_ORIGIN_REQUIRED] Cloudflare for SaaS fallback origin on zone "${BACI_SAAS_CUSTOM_HOSTNAME_ZONE}" must be active on "${BACI_SAAS_FALLBACK_ORIGIN}"`
      );
    }
    saasFallbackOrigin = fb.origin.trim().toLowerCase();
  }

  return {
    accountId,
    r2Bucket: hasBucket ? 'exists' : 'created',
    namespaces,
    verifiedZones,
    saasFallbackOrigin,
  };
}
