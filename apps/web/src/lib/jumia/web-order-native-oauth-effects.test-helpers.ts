import { vi } from 'vitest';
import { item, order } from './order-sync.test-helpers';
import { getJumiaOrderListingFingerprint } from './web-order-listing-fingerprint';
import { createJumiaWebNativeOAuthOrderEffects } from './web-order-native-oauth-effects';
import { parseJumiaOAuthOrderScope } from './web-order-oauth-scope';

export const id = (n: number) =>
  `a1000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
export const canonical = { canonicalId: id(6), jumiaOrderId: 'jumia-order-1' };
export const prefix = [
  ['BEGIN ISOLATION LEVEL READ COMMITTED READ WRITE'],
  ["SET LOCAL synchronous_commit = 'on'"],
  ['SHOW fsync'],
];
export const attestSql =
  'SELECT jumia_order_private.attest_native_oauth_order_window(p_request => $1::jsonb) AS result';
export const importSql =
  'SELECT jumia_order_private.import_native_oauth_order_member_with_cache(p_lease => $1::uuid,p_order => $2::text,p_listing => $3::text,p_projection => $4::jsonb,p_items => $5::jsonb,p_cache_frame => $6::jsonb,p_effect_scope => $7::jsonb) AS result';
export const carrySql =
  'SELECT jumia_order_private.record_native_oauth_order_carried_completion(p_lease => $1::uuid,p_order => $2::text,p_listing => $3::text,p_projection => $4::jsonb,p_items => $5::jsonb,p_cache_frame => $6::jsonb,p_effect_scope => $7::jsonb) AS result';
export const finishSql =
  'SELECT jumia_order_private.finish_native_oauth_order_window(p_lease => $1::uuid,p_upper => $2::timestamptz) AS result';

export function input(countryCode = 'NG') {
  const shopId = id(4);
  const oauthAuthority = parseJumiaOAuthOrderScope({
    connectionType: 'oauth',
    shopId,
    familyId: id(5),
    credentialVersion: '8',
    orderCountries: ['GH', 'NG'],
  });
  if (!oauthAuthority) throw new Error('Invalid synthetic OAuth family');
  const scope = {
    merchantId: id(1),
    integrationId: id(2),
    shopId,
    authorizationId: null,
    countryCode: null,
    marketplaceKey: 'oauth' as const,
    environment: 'staging' as const,
    oauthAuthority,
  };
  const country = { ...order.country, code: countryCode };
  const listing = { ...order, shopIds: [shopId], totalItems: 2, country };
  const member = {
    countryCode,
    orderId: listing.id,
    updatedAt: listing.updatedAt,
    totalItems: listing.totalItems,
    listingFingerprint: getJumiaOrderListingFingerprint(listing),
  };
  const leaseId = id(3);
  const updatedBefore = '2026-04-25T08:10:00Z';
  const window = {
    leaseId,
    scope,
    credentialVersion: '8',
    priorCursor: '2026-04-25T08:00:00Z',
    updatedAfter: '2026-04-25T08:00:00Z',
    updatedBefore,
    members: [member],
  };
  return {
    window,
    ready: {
      ...window,
      status: 'ready',
      members: [{ ...member, status: 'pending' }],
    },
    finish: { leaseId, updatedBefore },
    import: {
      scope,
      leaseId,
      member,
      order: listing,
      itemsSample: {
        orderId: listing.id,
        orderNumber: listing.number,
        items: [
          { ...item, id: 'item-2', shopId, country },
          { ...item, id: 'item-1', shopId, country },
        ],
      },
    },
  };
}

type Acquire = Parameters<typeof createJumiaWebNativeOAuthOrderEffects>[0];
type Session = NonNullable<Awaited<ReturnType<Acquire>>>;
type Result = Awaited<ReturnType<Session['query']>>;
type Status = ReturnType<Session['getTransactionStatus']>;
export function native(value: unknown) {
  const controller = new AbortController();
  let status: Status = 'I';
  const setStatus = (next: Status) => {
    status = next;
  };
  const query = vi.fn<Session['query']>((sql) => {
    if (sql === prefix[0]?.[0]) {
      status = 'T';
      return Promise.resolve({ command: 'BEGIN', rows: [] });
    }
    if (sql === prefix[1]?.[0])
      return Promise.resolve({ command: 'SET', rows: [] });
    if (sql === 'SHOW fsync')
      return Promise.resolve({ command: 'SHOW', rows: [{ fsync: 'on' }] });
    if (sql === 'COMMIT') {
      status = 'I';
      return Promise.resolve({ command: 'COMMIT', rows: [] });
    }
    if ([attestSql, importSql, carrySql, finishSql].includes(sql))
      return Promise.resolve({ command: 'SELECT', rows: [{ result: value }] });
    return Promise.reject(new Error('Unexpected synthetic native statement'));
  });
  const dispose = vi.fn<Session['dispose']>(() => true);
  const session = { query, dispose, getTransactionStatus: () => status };
  const acquire = vi.fn<Acquire>(() => Promise.resolve(session));
  const effects = createJumiaWebNativeOAuthOrderEffects(acquire);
  const hold = (at: string) => {
    const entered = Promise.withResolvers<void>();
    const waiting = Promise.withResolvers<Result>();
    const normal = query.getMockImplementation();
    query.mockImplementation((sql, values) => {
      if (sql !== at && normal) return normal(sql, values);
      entered.resolve();
      return waiting.promise;
    });
    return { entered: entered.promise, reply: waiting.resolve };
  };
  return {
    effects,
    signal: controller.signal,
    controller,
    query,
    dispose,
    acquire,
    session,
    setStatus,
    hold,
  };
}
