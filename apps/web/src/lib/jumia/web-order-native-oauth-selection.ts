import 'server-only';
import { z } from 'zod';
import { getJumiaSyncLowerBound } from './order-sync-mappers';
import {
  type JumiaOAuthOrderScope,
  parseJumiaOAuthOrderScope,
} from './web-order-oauth-scope';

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

export function validJumiaIssuedOrderExpiry(expiresAt: number, now: number) {
  return (
    Number.isSafeInteger(expiresAt) &&
    expiresAt > now &&
    expiresAt - now <= MAX_LEASE_MS
  );
}

const realUuid = z
  .custom<string>(isJumiaOrderUuid)
  .refine(
    (value) =>
      value !== '00000000-0000-0000-0000-000000000000' &&
      value !== 'ffffffff-ffff-ffff-ffff-ffffffffffff'
  );
const utcSecondTimestamp = z.iso.datetime({ precision: 0 });
const config = z.strictObject({
  orders: z.literal(true).optional(),
  stock: z.boolean().optional(),
});
const row = z.strictObject({
  id: realUuid,
  merchant_id: realUuid,
  shop_id: realUuid,
  country_code: z.null(),
  marketplace_key: z.literal('oauth'),
  connection_method: z.literal('oauth'),
  jumia_authorization_id: z.null(),
  sync_config: config.readonly(),
  platform: z.literal('jumia'),
  is_active: z.literal(true),
});
const receipt = z.strictObject({
  windowId: realUuid,
  leaseId: realUuid,
  environment: z.enum(['staging', 'production']),
  credentialVersion: z.string(),
  priorCursor: utcSecondTimestamp,
  updatedAfter: utcSecondTimestamp,
  checkpoint: utcSecondTimestamp,
  expiresAt: z.int().positive(),
  row: row.readonly(),
  oauthAuthority: z.unknown(),
});

export type JumiaNativeOAuthOrderSelection = Readonly<
  Omit<z.infer<typeof receipt>, 'oauthAuthority'> & {
    oauthAuthority: JumiaOAuthOrderScope;
  }
>;

function snapshotProjection(
  input: unknown,
  shape: Record<string, unknown>,
  allowMissing = false
): Record<string, unknown> | null {
  if (input === null || typeof input !== 'object') return null;
  const prototype = Object.getPrototypeOf(input);
  if (prototype !== null && prototype !== Object.prototype) return null;
  const keys = Reflect.ownKeys(input);
  if (!allowMissing && keys.length !== Object.keys(shape).length) return null;
  const snapshot: Record<string, unknown> = {};
  for (const key of keys) {
    if (typeof key !== 'string' || !Object.hasOwn(shape, key)) return null;
    const field = Object.getOwnPropertyDescriptor(input, key);
    if (
      !field?.enumerable ||
      !Object.hasOwn(field, 'value') ||
      field.value === undefined
    )
      return null;
    snapshot[key] = field.value;
  }
  return snapshot;
}

/** Validate and freeze the exact owner-side JSON projection, not its transport
 * or commit provenance. The fresh-open adapter checks window/lease equality;
 * the general receipt shape allows a different lease for the same window. */
export function parseJumiaNativeOAuthOrderSelection(
  value: unknown
): JumiaNativeOAuthOrderSelection | null {
  const root = snapshotProjection(value, receipt.shape);
  if (!root) return null;
  const storedRow = snapshotProjection(root.row, row.shape);
  if (!storedRow) return null;
  const syncConfig = snapshotProjection(
    storedRow.sync_config,
    config.shape,
    true
  );
  if (!syncConfig) return null;
  const oauthAuthority = parseJumiaOAuthOrderScope(root.oauthAuthority);
  if (!oauthAuthority) return null;
  const parsed = receipt.safeParse({
    ...root,
    row: { ...storedRow, sync_config: syncConfig },
  });
  if (!parsed.success) return null;
  const selected = parsed.data;
  const now = Date.now();
  if (
    oauthAuthority.shopId !== selected.row.shop_id ||
    oauthAuthority.credentialVersion !== selected.credentialVersion ||
    !Number.isFinite(utcSecond(selected.priorCursor)) ||
    !validJumiaIssuedOrderRange(
      selected.priorCursor,
      selected.updatedAfter,
      selected.checkpoint,
      now
    ) ||
    !validJumiaIssuedOrderExpiry(selected.expiresAt, now)
  )
    return null;
  return Object.freeze({ ...selected, oauthAuthority });
}
