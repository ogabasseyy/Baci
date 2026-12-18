import 'server-only';
import { z } from 'zod';
import {
  isBoundedJumiaStorageKey,
  isJumiaOrderUuid,
} from './web-order-sync-selection';

type Marketplace = Readonly<{ marketplaceKey: string; countryCode: string }>;
type Selection = Readonly<{ shopId: string }> &
  (
    | Readonly<{ connectionType: 'oauth' }>
    | (Readonly<{ connectionType: 'self_authorization' }> & Marketplace)
  );
type ShopScope = Readonly<{
  shopId: string;
  orderCountries: readonly string[];
  stockMarketplace: Marketplace | null;
}>;

const MAX_SHOPS = 100;
const MAX_CLIENTS = 512;
// Vendor Center's documented order markets. An unknown country is not
// authority to request the provider's unfiltered country fallback.
const country = z.enum([
  'CI',
  'DZ',
  'EG',
  'GH',
  'KE',
  'MA',
  'NG',
  'SN',
  'TN',
  'UG',
  'ZA',
]);
const descriptor = z
  .string()
  .min(1)
  .max(512)
  .refine((value) => value.trim().length > 0);
const marketplaceKey = z.custom<string>(
  (value) =>
    isBoundedJumiaStorageKey(value) &&
    !['default', 'oauth'].includes(value.toLowerCase())
);
const businessClient = z.object({
  name: descriptor,
  shortCode: descriptor,
  code: marketplaceKey,
  countryCode: country,
  status: z
    .enum(['ACTIVE', 'INACTIVE', 'PENDING', 'active', 'inactive', 'pending'])
    .transform((value) => value.toUpperCase()),
});
type Client = z.infer<typeof businessClient>;

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isRealShopId(value: unknown): value is string {
  return (
    isJumiaOrderUuid(value) &&
    value !== '00000000-0000-0000-0000-000000000000' &&
    value !== 'ffffffff-ffff-ffff-ffff-ffffffffffff'
  );
}

/** Project identity evidence from the full bounded JSON response for a
 * lease-bound /shops read. This parser does not attest that a send was
 * authorized or that the bearer, scope, or observation is still current. */
export function projectJumiaOperationalShopScope(
  status: number,
  body: unknown,
  selection: Selection
): ShopScope | null {
  // Preserve exact legacy envelope handling for selected-shop orders only.
  // Vendor Center documents a bare array, not a shops envelope.
  const rows =
    isRecord(body) &&
    Reflect.ownKeys(body).length === 1 &&
    Object.hasOwn(body, 'shops')
      ? body.shops
      : body;
  if (
    status !== 200 ||
    !isRealShopId(selection.shopId) ||
    !Array.isArray(rows) ||
    !rows.length ||
    rows.length > MAX_SHOPS
  )
    return null;
  const shops = new Set<string>();
  let selected: Client[] | undefined;
  let remaining = MAX_CLIENTS;
  for (const shop of rows as readonly unknown[]) {
    if (
      !isRecord(shop) ||
      !isRealShopId(shop.id) ||
      shops.has(shop.id) ||
      !descriptor.safeParse(shop.name).success ||
      !descriptor.safeParse(shop.email).success ||
      !Array.isArray(shop.businessClients) ||
      shop.businessClients.length > remaining
    )
      return null;
    shops.add(shop.id);
    remaining -= shop.businessClients.length;
    const clients: Client[] = [];
    const codes = new Set<string>();
    for (const raw of shop.businessClients as readonly unknown[]) {
      const parsed = businessClient.safeParse(raw);
      if (!parsed.success || codes.has(parsed.data.code)) return null;
      codes.add(parsed.data.code);
      clients.push(parsed.data);
    }
    if (shop.id === selection.shopId) selected = clients;
  }
  if (!selected) return null;
  const active = selected.filter(({ status }) => status === 'ACTIVE');
  if (!active.length) return null;
  let orderCountries: string[];
  if (selection.connectionType === 'self_authorization') {
    const matching = selected.filter(
      (client) =>
        client.countryCode === selection.countryCode &&
        client.status !== 'INACTIVE'
    );
    const [client] = matching;
    if (
      matching.length !== 1 ||
      client?.status !== 'ACTIVE' ||
      client.code !== selection.marketplaceKey
    )
      return null;
    orderCountries = [client.countryCode];
  } else if (selection.connectionType === 'oauth') {
    orderCountries = [
      ...new Set(active.map(({ countryCode }) => countryCode)),
    ].sort();
  } else {
    return null;
  }
  // The global stock request has no shop/market selector. A sole active
  // client on one selected shop is insufficient when the grant sees others.
  const sole =
    Array.isArray(body) &&
    shops.size === 1 &&
    active.length === 1 &&
    !selected.some(({ status }) => status === 'PENDING')
      ? active[0]
      : undefined;
  return Object.freeze({
    shopId: selection.shopId,
    orderCountries: Object.freeze(orderCountries),
    stockMarketplace: sole
      ? Object.freeze({
          marketplaceKey: sole.code,
          countryCode: sole.countryCode,
        })
      : null,
  });
}
