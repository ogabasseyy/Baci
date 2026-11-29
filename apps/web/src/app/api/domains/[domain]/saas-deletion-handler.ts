import type { SupabaseClient } from '@supabase/supabase-js';
import { revalidateTag } from 'next/cache';
import { after, NextResponse } from 'next/server';
import { revalidateMerchantFeed } from '@/lib/cache-revalidation';
import { readCloudflareSaasConfig } from '@/lib/cloudflare-saas';
import {
  createDomainLifecycleWriter,
  type DomainBindingRow,
} from '@/lib/domain-lifecycle-writer';
import { reconcileDeletingBinding } from '@/lib/domain-saas-orchestrator';
import { triggerDomainEdgeConfigSync } from '@/lib/edge-config-sync';
import { getStorefrontPublicationResponseCacheTag } from '@/lib/proxy/public-cache-policy';
import { buildStorefrontMerchantLookupTags } from '@/lib/tenant-cache-tags';
import { purgeVercelStorefrontPublicationCache } from '@/lib/vercel-storefront-publication-cache';

export interface SaasDeletionHandlerInput {
  domainId: string;
  merchantId: string;
  normalizedDomain: string;
  supabase: SupabaseClient;
}

export async function handleSaasDomainDeletion({
  domainId,
  merchantId,
  normalizedDomain,
  supabase,
}: SaasDeletionHandlerInput): Promise<NextResponse | null> {
  const { data: bindingRow, error: bindingError } = await supabase
    .from('domain_provider_bindings')
    .select(
      'id, domain_id, merchant_id, hostname, dns_routing_provider, cloudflare_zone_id, cloudflare_hostname_id, requested_is_primary, lifecycle_state, current_operation_id, in_flight_lease_until, cloudflare_create_state, vercel_create_state, next_reconcile_at, provider_verification_records'
    )
    .eq('domain_id', domainId)
    .maybeSingle();

  if (bindingError) {
    console.error('Error querying domain provider binding:', bindingError);
    return NextResponse.json(
      { error: 'Failed to inspect domain lifecycle state' },
      { status: 500 }
    );
  }

  if (!bindingRow) {
    return null;
  }

  const cfConfig = readCloudflareSaasConfig();
  const writer = createDomainLifecycleWriter();
  if (!cfConfig || !writer) {
    return NextResponse.json(
      { error: 'Domain lifecycle service is unavailable' },
      { status: 503 }
    );
  }

  const { data: deletionReq, error: reqError } = await supabase.rpc(
    'request_merchant_domain_deletion',
    { p_merchant_id: merchantId, p_hostname: normalizedDomain }
  );

  if (reqError) {
    if (reqError.message?.includes('in_flight_lease_active')) {
      return NextResponse.json(
        { error: 'Domain provisioning is in progress. Try again shortly.' },
        { status: 409 }
      );
    }
    return NextResponse.json(
      { error: 'Failed to start domain deletion' },
      { status: 500 }
    );
  }

  const reqData = deletionReq as {
    status: 'not_found' | 'legacy' | 'deleting' | 'in_flight';
    domain_id?: string;
    binding_id?: string;
    operation_id?: string;
    cloudflare_zone_id?: string | null;
    cloudflare_hostname_id?: string | null;
    cloudflare_create_state?: DomainBindingRow['cloudflare_create_state'];
    vercel_create_state?: DomainBindingRow['vercel_create_state'];
  };

  if (reqData.status === 'not_found') {
    return NextResponse.json({ error: 'Domain not found' }, { status: 404 });
  }

  if (reqData.status === 'in_flight') {
    return NextResponse.json(
      {
        success: true,
        released: false,
        lifecycleState: 'deleting',
      },
      { status: 202 }
    );
  }

  if (reqData.status !== 'deleting' || !reqData.operation_id) {
    return NextResponse.json(
      { error: 'Unexpected domain deletion state' },
      { status: 500 }
    );
  }

  const typedBinding = bindingRow as unknown as DomainBindingRow;
  const result = await reconcileDeletingBinding(
    {
      ...typedBinding,
      lifecycle_state: 'deleting',
      current_operation_id: reqData.operation_id,
      cloudflare_zone_id:
        reqData.cloudflare_zone_id ?? typedBinding.cloudflare_zone_id,
      cloudflare_hostname_id:
        reqData.cloudflare_hostname_id ?? typedBinding.cloudflare_hostname_id,
      cloudflare_create_state:
        reqData.cloudflare_create_state ?? typedBinding.cloudflare_create_state,
      vercel_create_state:
        reqData.vercel_create_state ?? typedBinding.vercel_create_state,
    },
    { cfConfig, writer }
  );

  if (result.released) {
    const lookupTags = buildStorefrontMerchantLookupTags(normalizedDomain);
    const publicationTag = getStorefrontPublicationResponseCacheTag(
      '/',
      normalizedDomain
    );
    const purgeTags = publicationTag
      ? [...lookupTags, publicationTag]
      : lookupTags;
    for (const tag of lookupTags) {
      revalidateTag(tag, { expire: 0 });
    }
    await purgeVercelStorefrontPublicationCache(purgeTags, {
      mode: 'delete',
    }).catch(() => undefined);
  }

  revalidateMerchantFeed(merchantId);
  after(() => triggerDomainEdgeConfigSync());

  return NextResponse.json(
    {
      success: true,
      released: result.released,
      lifecycleState: result.released ? 'deleted' : 'deleting_reconciling',
    },
    { status: result.released ? 200 : 202 }
  );
}
