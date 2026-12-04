import 'server-only';
import { z } from 'zod';
import type { JumiaOrder, JumiaOrderItem } from '@/schemas/jumia';

const realUuid = z
  .guid()
  .refine(
    (value) =>
      value.length === 36 &&
      value === value.toLowerCase() &&
      value !== '00000000-0000-0000-0000-000000000000' &&
      value !== 'ffffffff-ffff-ffff-ffff-ffffffffffff'
  );
const maxCredentialVersion = '9223372036854775807';
const maxObservedCountries = 11;
const familyListingParams = new Set([
  'shopId',
  'updatedAfter',
  'updatedBefore',
  'size',
  'token',
]);
// Match the verified shop observation projection and its owner-side seal
// (20261203183000); a syntactically valid but unobserved market is not proof.
const observedCountry = z.enum([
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
const projection = z.strictObject({
  connectionType: z.literal('oauth'),
  shopId: realUuid,
  familyId: realUuid,
  credentialVersion: z
    .string()
    .regex(/^[1-9][0-9]{0,18}$/u)
    .refine(
      (value) =>
        value.length < maxCredentialVersion.length ||
        value <= maxCredentialVersion
    ),
  orderCountries: z
    .array(observedCountry)
    .min(1)
    .max(maxObservedCountries)
    .refine((countries) =>
      countries.every((country, index) => {
        const previous = countries[index - 1];
        return previous === undefined || previous < country;
      })
    )
    .readonly(),
});
const parsedProjection = projection
  .readonly()
  .brand<'JumiaOAuthOrderScopeShape'>();

export type JumiaOAuthOrderScope = z.infer<typeof parsedProjection>;
type CountryField = Readonly<Pick<JumiaOrder['country'], 'code'>>;
type OrderFields = Readonly<{
  shopIds: Readonly<JumiaOrder['shopIds']>;
  country: CountryField;
}>;
type ItemFields = Readonly<Pick<JumiaOrderItem, 'shopId'>> &
  Readonly<{ country: CountryField }>;

function snapshotCountries(value: unknown): unknown[] | null {
  if (!Array.isArray(value)) return null;
  const length = value.length;
  if (
    length < 1 ||
    length > maxObservedCountries ||
    Reflect.ownKeys(value).length !== length + 1
  )
    return null;
  const countries: unknown[] = [];
  for (let index = 0; index < length; index++) {
    const entry = Object.getOwnPropertyDescriptor(value, index);
    if (!entry?.enumerable || !Object.hasOwn(entry, 'value')) return null;
    countries.push(entry.value);
  }
  return countries;
}

/** Checks and snapshots a projection's shape only. A caller still needs a
 * current owner-issued receipt that binds the complete scope to its lease. */
export function parseJumiaOAuthOrderScope(
  value: unknown
): JumiaOAuthOrderScope | null {
  if (value === null || typeof value !== 'object' || Array.isArray(value))
    return null;
  const keys = Object.keys(projection.shape);
  if (Reflect.ownKeys(value).length !== keys.length) return null;
  const snapshot: Record<string, unknown> = {};
  for (const key of keys) {
    const field = Object.getOwnPropertyDescriptor(value, key);
    if (!field?.enumerable || !Object.hasOwn(field, 'value')) return null;
    snapshot[key] = field.value;
  }
  const orderCountries = snapshotCountries(snapshot.orderCountries);
  if (!orderCountries) return null;
  const parsed = parsedProjection.safeParse({ ...snapshot, orderCountries });
  return parsed.success ? parsed.data : null;
}

/** Missing is the SA variant; a present but malformed field is never absent. */
export function readJumiaOAuthOrderAuthority(
  source: object
): JumiaOAuthOrderScope | null | undefined {
  if (!('oauthAuthority' in source)) return undefined;
  const field = Object.getOwnPropertyDescriptor(source, 'oauthAuthority');
  return field?.enumerable && Object.hasOwn(field, 'value')
    ? parseJumiaOAuthOrderScope(field.value)
    : null;
}

/** OAuth listing is shop-only, even if the shop currently has one country. */
export function getJumiaOAuthOrderQueryFilters(
  scope: JumiaOAuthOrderScope
): Readonly<{ shopId: string }> {
  return { shopId: scope.shopId };
}

export function isJumiaOAuthOrderListQuery(
  scope: JumiaOAuthOrderScope,
  query: URLSearchParams
) {
  return (
    query.getAll('shopId').length === 1 &&
    query.get('shopId') === scope.shopId &&
    [...query.keys()].every((key) => familyListingParams.has(key))
  );
}

export function isJumiaOAuthOrderInScope(
  scope: JumiaOAuthOrderScope,
  order: OrderFields
): boolean {
  return getJumiaScopedOAuthOrderCountry(scope, order) !== undefined;
}

export function getJumiaScopedOAuthOrderCountry(
  scope: JumiaOAuthOrderScope,
  order: OrderFields
): string | undefined {
  const { shopIds, country } = order;
  const countryCode = country?.code;
  return Array.isArray(shopIds) &&
    shopIds.length === 1 &&
    shopIds[0] === scope.shopId
    ? scope.orderCountries.find((code) => code === countryCode)
    : undefined;
}

export function isJumiaOAuthOrderItemInScope(
  scope: JumiaOAuthOrderScope,
  order: OrderFields,
  item: ItemFields
): boolean {
  const countryCode = getJumiaScopedOAuthOrderCountry(scope, order);
  return (
    countryCode !== undefined &&
    item.shopId === scope.shopId &&
    item.country?.code === countryCode
  );
}
