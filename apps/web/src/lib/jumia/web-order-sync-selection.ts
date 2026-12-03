import 'server-only';
import { z } from 'zod';
import type { JumiaEnvironment } from './helpers';
import {
  getJumiaSyncLowerBound,
  type MarketplaceIntegrationRow,
} from './order-sync-mappers';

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
}>;
export type SelectActiveJumiaOrderIntegrations = (
  filter: Readonly<{
    platform: 'jumia';
    isActive: true;
    environment: JumiaEnvironment;
  }>,
  signal: AbortSignal
) => Promise<readonly Selection[]>;

const MAX_LEASE_MS = 5 * 60_000;
const MAX_WINDOW_MS = 24 * 60 * 60_000;
const cursorTimestamp = z.iso.datetime({ offset: true });

export function isJumiaOrderUuid(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length === 36 &&
    /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(value)
  );
}
export function isBoundedJumiaStorageKey(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length > 0 &&
    value.length <= 256 &&
    !value.includes('\0') &&
    Buffer.byteLength(value, 'utf8') <= 256 &&
    Buffer.from(value, 'utf8').toString('utf8') === value &&
    value.trim() === value
  );
}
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
function utcSecond(value: string) {
  if (typeof value !== 'string') return Number.NaN;
  const ms = Date.parse(value);
  return Number.isFinite(ms) &&
    new Date(ms).toISOString().replace('.000Z', 'Z') === value &&
    !value.includes('.')
    ? ms
    : Number.NaN;
}

/** Storage pins both endpoints. The first native floor can clamp the normal
 * overlap, so neither the integration cursor nor a recomputed lower bound
 * has authority to widen it. SQL verifies exact equality to the live lease. */
export function validJumiaIssuedOrderRange(
  priorCursor: string,
  updatedAfter: string,
  updatedBefore: string,
  now = Date.now()
) {
  if (
    !isBoundedJumiaStorageKey(priorCursor) ||
    !cursorTimestamp.safeParse(priorCursor).success
  )
    return false;
  const prior = Date.parse(priorCursor);
  const lower = utcSecond(updatedAfter);
  const upper = utcSecond(updatedBefore);
  return (
    prior >= 0 &&
    lower >= Date.parse(getJumiaSyncLowerBound(priorCursor)) &&
    lower <= prior &&
    upper > prior &&
    upper <= now &&
    upper - prior <= MAX_WINDOW_MS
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
  const now = Date.now();
  return raw.map((entry: Selection) => {
    // Pin values before validating them; do not carry unselected row fields.
    const {
      environment: selectedEnvironment,
      leaseId,
      credentialVersion,
      priorCursor,
      updatedAfter,
      checkpoint,
      expiresAt,
    } = entry;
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
    } = entry.row;
    if (
      selectedEnvironment !== environment ||
      platform !== 'jumia' ||
      is_active !== true ||
      !isJumiaOrderUuid(id) ||
      !isJumiaOrderUuid(merchant_id) ||
      !isJumiaOrderUuid(leaseId) ||
      !isJumiaOrderUuid(jumia_authorization_id) ||
      connection_method !== 'self_authorization' ||
      !isNamedScope(shop_id) ||
      !isNamedScope(marketplace_key) ||
      country_code !== 'NG' ||
      orderSyncScope !== undefined ||
      !isSyncConfig(sync_config) ||
      !validJumiaIssuedOrderRange(priorCursor, updatedAfter, checkpoint, now) ||
      !Number.isSafeInteger(expiresAt) ||
      expiresAt <= now ||
      expiresAt - now > MAX_LEASE_MS ||
      typeof credentialVersion !== 'string' ||
      !/^[1-9][0-9]{0,18}$/.test(credentialVersion) ||
      BigInt(credentialVersion) > 9223372036854775807n ||
      ids.has(id) ||
      leases.has(leaseId) ||
      shops.has(shop_id) ||
      (grants.has(jumia_authorization_id) &&
        grants.get(jumia_authorization_id) !== merchant_id)
    )
      throw Error('Invalid Jumia order selection');
    ids.add(id);
    leases.add(leaseId);
    shops.add(shop_id);
    grants.set(jumia_authorization_id, merchant_id);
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
      scope: Object.freeze({
        environment,
        merchantId: merchant_id,
        integrationId: id,
        shopId: shop_id,
        countryCode: country_code,
        marketplaceKey: marketplace_key,
        authorizationId: jumia_authorization_id,
      }),
    });
  });
}
