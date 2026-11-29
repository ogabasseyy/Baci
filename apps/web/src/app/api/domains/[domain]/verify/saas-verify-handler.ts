import type { SupabaseClient } from '@supabase/supabase-js';
import { revalidateTag } from 'next/cache';
import { after, NextResponse } from 'next/server';
import { revalidateMerchantFeed } from '@/lib/cache-revalidation';
import {
  extractCloudflareVerificationRecords,
  findCloudflareCustomHostnameByName,
  getCloudflareCustomHostname,
  readCloudflareSaasConfig,
} from '@/lib/cloudflare-saas';
import { createDomainLifecycleWriter } from '@/lib/domain-lifecycle-writer';
import { probeStorefrontRouting } from '@/lib/domain-saas-orchestrator';
import { triggerDomainEdgeConfigSync } from '@/lib/edge-config-sync';
import { getStorefrontPublicationResponseCacheTag } from '@/lib/proxy/public-cache-policy';
import { buildStorefrontMerchantLookupTags } from '@/lib/tenant-cache-tags';
import { vercel } from '@/lib/vercel';
import { purgeVercelStorefrontPublicationCache } from '@/lib/vercel-storefront-publication-cache';

export interface SaasVerifyBindingRow {
  cloudflare_hostname_id: string | null;
  cloudflare_zone_id: string | null;
  domain_id: string;
  hostname: string;
  id: string;
  lifecycle_state: string;
  provider_verification_records: unknown;
}

export interface SaasVerifyHandlerInput {
  bindingRow: SaasVerifyBindingRow;
  domainId: string;
  getVerificationErrorMessage: (
    verification:
      | Array<{ type: string; domain: string; value: string; reason: string }>
      | undefined,
    domain: string
  ) => string;
  merchantId: string;
  supabase: SupabaseClient;
}

export async function handleSaasDomainVerification({
  bindingRow,
  domainId,
  getVerificationErrorMessage,
  merchantId,
  supabase,
}: SaasVerifyHandlerInput): Promise<NextResponse> {
  const cfConfig = readCloudflareSaasConfig();
  const writer = createDomainLifecycleWriter();
  if (!cfConfig || !writer) {
    return NextResponse.json(
      { success: false, error: 'Domain lifecycle service is unavailable' },
      { status: 503 }
    );
  }

  const zoneConfig = {
    ...cfConfig,
    zoneId: bindingRow.cloudflare_zone_id ?? cfConfig.zoneId,
  };
  const cfRemote = bindingRow.cloudflare_hostname_id
    ? await getCloudflareCustomHostname(
        bindingRow.cloudflare_hostname_id,
        zoneConfig
      )
    : await findCloudflareCustomHostnameByName(bindingRow.hostname, zoneConfig);

  const cfRecords = extractCloudflareVerificationRecords(
    bindingRow.hostname,
    cfRemote
  );
  const cfActive =
    cfRemote?.status === 'active' && cfRemote?.ssl?.status === 'active';

  const vercelResult = await vercel.verifyDomain(bindingRow.hostname);
  const persistedVercelRecords = Array.isArray(
    bindingRow.provider_verification_records
  )
    ? bindingRow.provider_verification_records.filter(
        (record: { purpose?: string }) => record?.purpose === 'vercel_ownership'
      )
    : [];
  const liveVercelRecords = (vercelResult.verification ?? [])
    .filter((v) => v.type === 'TXT' && v.domain && v.value)
    .map((v) => ({
      name: v.domain,
      purpose: 'vercel_ownership' as const,
      status: 'pending' as const,
      type: 'TXT' as const,
      value: v.value,
    }));
  const mergedVercelRecords = [...persistedVercelRecords];
  for (const live of liveVercelRecords) {
    if (
      !mergedVercelRecords.some(
        (r: { name?: string; value?: string }) =>
          r.name === live.name && r.value === live.value
      )
    ) {
      mergedVercelRecords.push(live);
    }
  }
  const verificationRecords = [...cfRecords, ...mergedVercelRecords];
  if (!cfActive || !vercelResult.verified) {
    return NextResponse.json(
      {
        success: false,
        verified: false,
        lifecycleState: bindingRow.lifecycle_state,
        verificationRecords,
        error: !cfActive
          ? 'Cloudflare hostname or SSL certificate is still pending validation.'
          : getVerificationErrorMessage(
              vercelResult.verification,
              bindingRow.hostname
            ),
      },
      { status: 400 }
    );
  }

  const { data: merchantRow } = await supabase
    .from('merchants')
    .select('slug')
    .eq('id', merchantId)
    .maybeSingle();

  const expectedSlug = merchantRow?.slug ?? '';
  if (!expectedSlug) {
    return NextResponse.json(
      {
        success: false,
        error: 'Merchant slug is unavailable for routing verification',
      },
      { status: 500 }
    );
  }

  const verifyOpId = crypto.randomUUID();
  await writer.advanceToVerifyingRouting(domainId, verifyOpId);
  await triggerDomainEdgeConfigSync();

  // Hard-expire any cached 404 misses or stale storefront documents for this hostname before probing
  const lookupTags = buildStorefrontMerchantLookupTags(bindingRow.hostname);
  const publicationTag = getStorefrontPublicationResponseCacheTag(
    '/',
    bindingRow.hostname
  );
  const purgeTags = publicationTag
    ? [...lookupTags, publicationTag]
    : lookupTags;
  for (const tag of lookupTags) {
    revalidateTag(tag, { expire: 0 });
  }
  const purgeResult = await purgeVercelStorefrontPublicationCache(purgeTags, {
    mode: 'delete',
  }).catch(() => ({ ok: false as const, reason: 'request_failed' as const }));

  if (!purgeResult.ok) {
    await writer.withdrawVerifyingRouting(domainId, verifyOpId);
    await triggerDomainEdgeConfigSync();
    for (const tag of lookupTags) {
      revalidateTag(tag, { expire: 0 });
    }
    return NextResponse.json(
      {
        success: false,
        verified: false,
        lifecycleState: 'pending_verification',
        verificationRecords,
        error:
          'Could not clear cached storefront responses before routing verification. Please retry.',
      },
      { status: 502 }
    );
  }

  const probe = await probeStorefrontRouting(bindingRow.hostname, expectedSlug);
  if (!probe.ok) {
    await writer.withdrawVerifyingRouting(domainId, verifyOpId);
    await triggerDomainEdgeConfigSync();
    for (const tag of lookupTags) {
      revalidateTag(tag, { expire: 0 });
    }
    await purgeVercelStorefrontPublicationCache(purgeTags, {
      mode: 'delete',
    }).catch(() => undefined);
    return NextResponse.json(
      {
        success: false,
        verified: false,
        lifecycleState: 'pending_verification',
        verificationRecords,
        error:
          probe.error ??
          'Storefront routing probe failed; domain remains pending.',
      },
      { status: 502 }
    );
  }

  await writer.commitDomainActive(domainId, verifyOpId);
  revalidateMerchantFeed(merchantId);

  // Publish the updated primary redirect synchronously with retry so an
  // active primary domain is not left pointing at the old redirect target.
  let edgeConfigSynced = await triggerDomainEdgeConfigSync();
  if (!edgeConfigSynced) {
    edgeConfigSynced = await triggerDomainEdgeConfigSync();
  }
  if (!edgeConfigSynced) {
    after(() => triggerDomainEdgeConfigSync());
  }

  return NextResponse.json({
    success: true,
    verified: true,
    lifecycleState: 'active',
    edgeConfigSynced,
    verificationRecords,
    message: 'Domain successfully verified and active!',
  });
}
