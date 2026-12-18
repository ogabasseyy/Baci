import type { SupabaseClient } from '@supabase/supabase-js';
import { revalidateTag } from 'next/cache';
import { NextResponse } from 'next/server';
import { revalidateMerchantFeed } from '@/lib/cache-revalidation';
import {
  CLOUDFLARE_SAAS_CNAME_TARGET,
  type CloudflareSaasConfig,
} from '@/lib/cloudflare-saas';
import type {
  DomainBindingRow,
  DomainLifecycleWriter,
} from '@/lib/domain-lifecycle-writer';
import { reconcileProvisioningBinding } from '@/lib/domain-saas-orchestrator';
import { merchantFeatureUpgradeResponse } from '@/lib/merchant-feature-gates';
import { getStorefrontPublicationResponseCacheTag } from '@/lib/proxy/public-cache-policy';
import { buildStorefrontMerchantLookupTags } from '@/lib/tenant-cache-tags';
import { purgeVercelStorefrontPublicationCache } from '@/lib/vercel-storefront-publication-cache';

export interface SaasOnboardingHandlerInput {
  cfConfig: CloudflareSaasConfig;
  domain: string;
  domainSelect: string;
  isPrimary?: boolean;
  merchantId: string;
  supabase: SupabaseClient;
  writer: DomainLifecycleWriter;
}

export async function handleSaasDomainOnboarding({
  cfConfig,
  domain,
  domainSelect,
  isPrimary,
  merchantId,
  supabase,
  writer,
}: SaasOnboardingHandlerInput): Promise<NextResponse> {
  if (domain.startsWith('www.')) {
    return NextResponse.json(
      {
        error:
          'Enter the root domain without the www. prefix (e.g., example.com).',
      },
      { status: 400 }
    );
  }

  const { data: reservation, error: reserveError } = await supabase.rpc(
    'reserve_merchant_domain_onboarding',
    {
      p_merchant_id: merchantId,
      p_hostname: domain,
      p_is_primary: isPrimary ?? null,
    }
  );

  if (reserveError) {
    const msg = reserveError.message ?? '';
    if (msg.includes('cloudflare_saas_onboarding_disabled')) {
      return NextResponse.json(
        { error: 'Cloudflare for SaaS onboarding is currently disabled' },
        { status: 503 }
      );
    }
    if (
      reserveError.code === '23505' ||
      msg.includes('domain_already_registered')
    ) {
      return NextResponse.json(
        { error: 'This domain is already registered' },
        { status: 409 }
      );
    }
    if (msg.includes('domain_deletion_in_progress')) {
      return NextResponse.json(
        {
          error: 'Domain deletion is still in progress. Try again shortly.',
        },
        { status: 409 }
      );
    }
    if (msg.includes('custom_domain_entitlement_required')) {
      return merchantFeatureUpgradeResponse('custom_domain');
    }
    if (msg.includes('forbidden_settings_edit')) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }
    console.error('Domain reservation error:', reserveError);
    return NextResponse.json(
      { error: 'Failed to reserve domain' },
      { status: 500 }
    );
  }

  const reserved = reservation as {
    status: 'reserved' | 'resumed' | 'in_flight';
    domain_id: string;
    binding_id?: string;
    operation_id: string;
    lifecycle_state: DomainBindingRow['lifecycle_state'];
    probe_withdrawn?: boolean;
    cloudflare_zone_id?: string | null;
    cloudflare_hostname_id?: string | null;
    cloudflare_create_state?: DomainBindingRow['cloudflare_create_state'];
    vercel_create_state?: DomainBindingRow['vercel_create_state'];
    verification_records?: DomainBindingRow['provider_verification_records'];
  };

  if (reserved.probe_withdrawn) {
    const lookupTags = buildStorefrontMerchantLookupTags(domain);
    const publicationTag = getStorefrontPublicationResponseCacheTag(
      '/',
      domain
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

  const { data: domainRow, error: domainLookupError } = await supabase
    .from('domains')
    .select(domainSelect)
    .eq('id', reserved.domain_id)
    .eq('merchant_id', merchantId)
    .maybeSingle();

  if (domainLookupError || !domainRow) {
    console.error('Post-reservation domain lookup failed:', domainLookupError);
    return NextResponse.json(
      { error: 'Failed to load reserved domain record' },
      { status: 500 }
    );
  }

  if (reserved.status === 'in_flight') {
    const inFlightRecords =
      reserved.verification_records && reserved.verification_records.length > 0
        ? reserved.verification_records
        : [
            {
              name: domain,
              purpose: 'routing' as const,
              status: 'pending' as const,
              type: 'CNAME' as const,
              value: CLOUDFLARE_SAAS_CNAME_TARGET,
            },
          ];

    return NextResponse.json(
      {
        domain: domainRow,
        lifecycleState: reserved.lifecycle_state,
        verificationRecords: inFlightRecords,
      },
      { status: 202 }
    );
  }

  const initialBinding: DomainBindingRow = {
    id: reserved.binding_id ?? reserved.domain_id,
    domain_id: reserved.domain_id,
    merchant_id: merchantId,
    hostname: domain,
    dns_routing_provider: 'cloudflare_saas',
    cloudflare_zone_id: reserved.cloudflare_zone_id ?? cfConfig.zoneId,
    cloudflare_hostname_id: reserved.cloudflare_hostname_id ?? null,
    requested_is_primary: isPrimary ?? false,
    lifecycle_state: reserved.lifecycle_state,
    current_operation_id: reserved.operation_id,
    in_flight_lease_until: null,
    cloudflare_create_state: reserved.cloudflare_create_state ?? 'none',
    vercel_create_state: reserved.vercel_create_state ?? 'none',
    next_reconcile_at: null,
    provider_verification_records: reserved.verification_records ?? [],
  };

  const reconciled = await reconcileProvisioningBinding(initialBinding, {
    cfConfig,
    writer,
  });

  revalidateMerchantFeed(merchantId);

  return NextResponse.json(
    {
      domain: domainRow,
      lifecycleState: reconciled.binding.lifecycle_state,
      verificationRecords: reconciled.verificationRecords,
      verification: {
        type: 'CNAME',
        name: domain,
        value: CLOUDFLARE_SAAS_CNAME_TARGET,
        instructions: `Point ${domain} to ${CLOUDFLARE_SAAS_CNAME_TARGET} and add any required TXT records`,
      },
    },
    { status: reconciled.settled ? 201 : 202 }
  );
}
