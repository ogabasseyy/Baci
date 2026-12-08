import {
  createWfpExperienceBroker,
  type WfpLifecycleBrokerDeps,
} from './wfp-lifecycle-broker';

export interface WfpR2StoragePort {
  putR2Object: WfpLifecycleBrokerDeps['putR2Object'];
  putR2ObjectIfMatch: NonNullable<WfpLifecycleBrokerDeps['putR2ObjectIfMatch']>;
  getR2Object: NonNullable<WfpLifecycleBrokerDeps['getR2Object']>;
  getR2ObjectEtag: NonNullable<WfpLifecycleBrokerDeps['getR2ObjectEtag']>;
  getR2ObjectContentType?: WfpLifecycleBrokerDeps['getR2ObjectContentType'];
  deleteR2Object: NonNullable<WfpLifecycleBrokerDeps['deleteR2Object']>;
}

/**
 * Constructs the production Workers-for-Platforms lifecycle broker from operator
 * environment variables (`CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_SAAS_ZONE_ID`,
 * `CLOUDFLARE_SAAS_ROUTE_TOKEN`, `CF_WFP_PREVIEW_TOKEN`, `CF_WFP_PROD_TOKEN`,
 * `WFP_BROKER_AUDIT_TOKEN`) and explicit R2 object-store ports.
 */
export function createWfpExperienceBrokerFromEnv(options: {
  storage: WfpR2StoragePort;
  env?: Readonly<Record<string, string | undefined>>;
  fetchImpl?: typeof fetch;
}) {
  const env = options.env ?? process.env;
  const accountId = env.CLOUDFLARE_ACCOUNT_ID?.trim() ?? '';
  if (!accountId) throw new Error('WFP_CLOUDFLARE_ACCOUNT_ID_MISSING');
  return createWfpExperienceBroker({
    accountId,
    saasZoneId: env.CLOUDFLARE_SAAS_ZONE_ID?.trim() || undefined,
    cloudflareRouteToken: env.CLOUDFLARE_SAAS_ROUTE_TOKEN?.trim() || undefined,
    previewToken: env.CF_WFP_PREVIEW_TOKEN?.trim() || undefined,
    prodToken: env.CF_WFP_PROD_TOKEN?.trim() || undefined,
    brokerAuditToken: env.WFP_BROKER_AUDIT_TOKEN?.trim() || undefined,
    previewDomain: env.BACI_PREVIEW_DOMAIN?.trim() || undefined,
    isolatedStoreDomain: env.BACI_ISOLATED_STORE_DOMAIN?.trim() || undefined,
    fetchImpl: options.fetchImpl,
    putR2Object: options.storage.putR2Object,
    putR2ObjectIfMatch: options.storage.putR2ObjectIfMatch,
    getR2Object: options.storage.getR2Object,
    getR2ObjectEtag: options.storage.getR2ObjectEtag,
    getR2ObjectContentType: options.storage.getR2ObjectContentType,
    deleteR2Object: options.storage.deleteR2Object,
  });
}
