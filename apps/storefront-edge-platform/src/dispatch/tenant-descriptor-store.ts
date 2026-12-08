import {
  deriveExpectedTenantWorkerScriptName,
  type StorefrontHostLookup,
  type TenantEdgeDescriptor,
  validateTenantEdgeDescriptor,
  verifyDescriptorMatchesHost,
} from './tenant-routing';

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
  },
  lookup: StorefrontHostLookup
): Promise<TenantEdgeDescriptor | null> {
  if (lookup.hostKind === 'preview') {
    if (!lookup.previewBuildPrefix) return null;
    const prevKey = `routing/previews/hosts/${lookup.previewHostLabel}.json`;
    const prevDesc = await verifyDescriptorMatchesHost(
      await readDescriptorKey(env.RELEASE_ASSETS, prevKey),
      lookup
    );
    if (!prevDesc) return null;
    const grantObj = await env.RELEASE_ASSETS.get(
      `routing/previews/merchants/${prevDesc.merchantId.toLowerCase()}.json`
    );
    if (!grantObj || grantObj.size > 65_536) return null;
    try {
      const grant = (await grantObj.json()) as {
        merchantId?: unknown;
        activeDigests?: unknown;
      };
      const grantMerchant =
        typeof grant?.merchantId === 'string'
          ? grant.merchantId.trim().toLowerCase()
          : '';
      const digests = Array.isArray(grant?.activeDigests)
        ? grant.activeDigests.map((d) =>
            typeof d === 'string' ? d.trim().toLowerCase() : ''
          )
        : [];
      return grantMerchant === prevDesc.merchantId.toLowerCase() &&
        digests.includes(prevDesc.buildDigest)
        ? prevDesc
        : null;
    } catch {
      return null;
    }
  }
  if (lookup.hostKind === 'custom-domain') {
    const domDesc = await verifyDescriptorMatchesHost(
      await readDescriptorKey(
        env.RELEASE_ASSETS,
        `routing/domains/${lookup.hostname}.json`
      ),
      lookup
    );
    if (!domDesc) return null;
    const slugDesc = await readDescriptorKey(
      env.RELEASE_ASSETS,
      `routing/slugs/${domDesc.merchantSlug}.json`
    );
    if (!slugDesc) return null;
    if (
      slugDesc.merchantId !== domDesc.merchantId ||
      slugDesc.merchantSlug !== domDesc.merchantSlug
    ) {
      return null;
    }
    const expectedSlugScript = await deriveExpectedTenantWorkerScriptName(
      slugDesc.merchantId,
      slugDesc.buildDigest
    );
    if (slugDesc.scriptName !== expectedSlugScript) return null;
    const authorized =
      slugDesc.customDomain === lookup.hostname ||
      (slugDesc.activeDomains?.includes(lookup.hostname) ?? false);
    return authorized ? { ...slugDesc, customDomain: lookup.hostname } : null;
  }
  const desc = await readDescriptorKey(
    env.RELEASE_ASSETS,
    `routing/slugs/${lookup.slug}.json`
  );
  return verifyDescriptorMatchesHost(desc, lookup);
}
