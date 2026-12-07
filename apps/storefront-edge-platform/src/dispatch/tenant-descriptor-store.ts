import {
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
    if (!slugDesc) return domDesc.requiresSlugPointer ? null : domDesc;
    if (slugDesc.merchantId !== domDesc.merchantId) return null;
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
