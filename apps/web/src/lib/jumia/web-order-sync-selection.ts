import 'server-only';
import type { JumiaEnvironment } from './helpers';
import type { MarketplaceIntegrationRow } from './order-sync-mappers';
import {
  isBoundedJumiaStorageKey,
  isJumiaOrderUuid,
  parseJumiaNativeOAuthOrderSelection,
  validJumiaIssuedOrderExpiry,
  validJumiaIssuedOrderRange,
} from './web-order-native-oauth-selection';
import type { JumiaWebOrderCredentialScope } from './web-order-sync-credential';

export {
  isBoundedJumiaStorageKey,
  isJumiaOrderUuid,
  validJumiaIssuedOrderRange,
};

/** The future selector must attest these fields from one DB-issued lease.
 * This validation checks shape and batch consistency, not DB ownership. */
type Selection = Readonly<{
  row: Omit<MarketplaceIntegrationRow, 'last_sync_at'> & {
    platform: 'jumia';
    is_active: true;
  };
  environment: JumiaEnvironment;
  leaseId: string;
  credentialVersion: string;
  priorCursor: string;
  updatedAfter: string;
  checkpoint: string;
  expiresAt: number;
  oauthAuthority?: unknown;
}>;
export type SelectActiveJumiaOrderIntegrations = (
  filter: Readonly<{
    platform: 'jumia';
    isActive: true;
    environment: JumiaEnvironment;
  }>,
  signal: AbortSignal
) => Promise<readonly Selection[]>;

function isNamedScope(value: unknown): value is string {
  return (
    isBoundedJumiaStorageKey(value) &&
    !['default', 'oauth'].includes(value.toLowerCase())
  );
}
function isSyncConfig(value: unknown): boolean {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  return (
    (!('orders' in value) || typeof value.orders === 'boolean') &&
    (!('stock' in value) || typeof value.stock === 'boolean')
  );
}
export async function selectWebOrderSyncRows(
  select: SelectActiveJumiaOrderIntegrations,
  environment: JumiaEnvironment,
  signal: AbortSignal
) {
  const raw = await select(
    { platform: 'jumia', isActive: true, environment },
    signal
  );
  if (!Array.isArray(raw)) throw Error('Invalid Jumia order selection');
  const ids = new Set<string>();
  const leases = new Set<string>();
  const shops = new Set<string>();
  const grants = new Map<string, string>();
  const families = new Map<string, string>();
  const now = Date.now();
  return raw.map((entry: Selection) => {
    const native =
      'oauthAuthority' in entry
        ? parseJumiaNativeOAuthOrderSelection(entry)
        : undefined;
    if (native === null) throw Error('Invalid Jumia order selection');
    // Pin values before validating them; do not carry unselected row fields.
    const {
      environment: selectedEnvironment,
      leaseId,
      credentialVersion,
      priorCursor,
      updatedAfter,
      checkpoint,
      expiresAt,
    } = native ?? entry;
    const oauthAuthority = native?.oauthAuthority;
    const sourceRow: Selection['row'] = (native ?? entry).row;
    const {
      id,
      merchant_id,
      shop_id,
      country_code,
      marketplace_key,
      connection_method,
      jumia_authorization_id,
      sync_config,
      platform,
      is_active,
      orderSyncScope,
    } = sourceRow;
    if (
      selectedEnvironment !== environment ||
      platform !== 'jumia' ||
      is_active !== true ||
      !isJumiaOrderUuid(id) ||
      !isJumiaOrderUuid(merchant_id) ||
      !isJumiaOrderUuid(leaseId) ||
      !isNamedScope(shop_id) ||
      ids.has(id) ||
      leases.has(leaseId) ||
      shops.has(shop_id)
    )
      throw Error('Invalid Jumia order selection');
    const scopeIds = {
      environment,
      merchantId: merchant_id,
      integrationId: id,
      shopId: shop_id,
    };
    let scope: JumiaWebOrderCredentialScope;
    if (oauthAuthority === undefined) {
      if (
        !isJumiaOrderUuid(jumia_authorization_id) ||
        connection_method !== 'self_authorization' ||
        !isNamedScope(marketplace_key) ||
        country_code !== 'NG' ||
        orderSyncScope !== undefined ||
        !isSyncConfig(sync_config) ||
        !validJumiaIssuedOrderRange(
          priorCursor,
          updatedAfter,
          checkpoint,
          now
        ) ||
        !validJumiaIssuedOrderExpiry(expiresAt, now) ||
        typeof credentialVersion !== 'string' ||
        !/^[1-9][0-9]{0,18}$/.test(credentialVersion) ||
        BigInt(credentialVersion) > 9223372036854775807n ||
        (grants.has(jumia_authorization_id) &&
          grants.get(jumia_authorization_id) !== merchant_id)
      )
        throw Error('Invalid Jumia order selection');
      grants.set(jumia_authorization_id, merchant_id);
      scope = {
        ...scopeIds,
        countryCode: country_code,
        marketplaceKey: marketplace_key,
        authorizationId: jumia_authorization_id,
      };
    } else {
      if (
        families.has(oauthAuthority.familyId) &&
        families.get(oauthAuthority.familyId) !== merchant_id
      )
        throw Error('Invalid Jumia order selection');
      families.set(oauthAuthority.familyId, merchant_id);
      scope = {
        ...scopeIds,
        countryCode: null,
        marketplaceKey: 'oauth',
        authorizationId: null,
        oauthAuthority,
      };
    }
    ids.add(id);
    leases.add(leaseId);
    shops.add(shop_id);
    return Object.freeze({
      leaseId,
      credentialVersion,
      priorCursor,
      updatedAfter,
      checkpoint,
      expiresAt,
      row: Object.freeze({
        id,
        merchant_id,
        shop_id,
        country_code,
        marketplace_key,
        connection_method,
        jumia_authorization_id,
        // Shape for the shared cache mapper only; never read a legacy cursor.
        last_sync_at: null,
        sync_config: structuredClone(sync_config),
      }),
      scope: Object.freeze(scope),
    });
  });
}
