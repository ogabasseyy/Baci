import 'server-only';
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { stableStringify } from '@/lib/stable-stringify';
import type { JumiaOrder } from '@/schemas/jumia';
import { jumiaPreflightCursorSchema } from '@/schemas/jumia/preflight-cursor';
import { getJumiaOrderQueryFilters } from './order-query-filters';
import { getJumiaSyncLowerBound } from './order-sync-mappers';
import { getOrders, type JumiaOrderReadClient, MAX_PAGES } from './orders';
import type { JumiaWebOrderCredentialScope } from './web-order-sync-credential';
import { isBoundedJumiaStorageKey } from './web-order-sync-selection';

// The SQL finish operation cannot attest a larger lease manifest.
const MAX_ORDER_LEASE_MEMBERS = 1_000;
const MAX_ORDER_LEASE_ITEMS = 10_000;
const MAX_ITEMS_PER_ORDER = 128;

type BoundWindow = Readonly<{
  leaseId: string;
  credentialVersion: string;
  scope: JumiaWebOrderCredentialScope;
  priorCursor: string;
  updatedBefore: string;
}>;
type OrderWindow = BoundWindow &
  Readonly<{
    updatedAfter: string;
    members: readonly Readonly<{
      orderId: string;
      updatedAt: string;
      listingFingerprint: string;
      totalItems: number;
    }>[];
  }>;

/** The durable scheduler must bind the complete fresh manifest to the exact
 * live lease, immutable window, scope and grant revision. A validated prefix
 * of exactly 1,001 distinct members can establish overflow only. It can return ready
 * only with a verdict for each supplied member, in request order. A completed
 * verdict requires independently proven unchanged canonical/items and cache
 * revisions, a persisted delivered receipt, and evidence attached to the
 * current lease for SQL finish. Compare the versioned listing fingerprint
 * exactly to rule out visible listing changes; neither it, an exact count,
 * nor updatedAt proves provider child item state is unchanged. Hold any changed or unproven member
 * that cannot safely be processed as pending. */
export type AttestJumiaOrderWindow = (
  window: OrderWindow,
  signal: AbortSignal
) => Promise<unknown>;

const readyReceipt = z.strictObject({
  status: z.literal('ready'),
  leaseId: z.string(),
  credentialVersion: z.string(),
  scope: z.strictObject({
    merchantId: z.string(),
    integrationId: z.string(),
    shopId: z.string(),
    countryCode: z.string().nullable(),
    marketplaceKey: z.string().nullable(),
    authorizationId: z.string().nullable(),
    environment: z.enum(['staging', 'production']),
  }),
  priorCursor: z.string(),
  updatedAfter: z.string(),
  updatedBefore: z.string(),
  members: z.array(
    z.strictObject({
      orderId: z.string(),
      updatedAt: z.string(),
      listingFingerprint: z.string().regex(/^v1:sha256:[0-9a-f]{64}$/),
      totalItems: z.int().min(1).max(MAX_ITEMS_PER_ORDER),
      status: z.enum(['pending', 'completed']),
    })
  ),
});

function listingFingerprint(order: JumiaOrder): string {
  // Hash the entire parsed listing, including nested and optional fields, so
  // updating a mapper cannot silently leave a newly consumed field unbound.
  // v1 uses UTF-8 of a domain separator and stable JSON, not raw wire bytes.
  const digest = createHash('sha256')
    .update('jumia-order-listing/v1\0', 'utf8')
    .update(stableStringify(order), 'utf8')
    .digest('hex');
  return `v1:sha256:${digest}`;
}

function exactScope(
  expected: JumiaWebOrderCredentialScope,
  actual: JumiaWebOrderCredentialScope
) {
  return (
    actual.merchantId === expected.merchantId &&
    actual.integrationId === expected.integrationId &&
    actual.shopId === expected.shopId &&
    actual.countryCode === expected.countryCode &&
    actual.marketplaceKey === expected.marketplaceKey &&
    actual.authorizationId === expected.authorizationId &&
    actual.environment === expected.environment
  );
}

function pendingFromReceipt(
  window: OrderWindow,
  orders: JumiaOrder[],
  raw: unknown
) {
  if (
    !raw ||
    typeof raw !== 'object' ||
    !('members' in raw) ||
    !Array.isArray(raw.members) ||
    raw.members.length !== orders.length
  )
    return null;
  const receipt = readyReceipt.safeParse(raw);
  if (!receipt.success) return null;
  const bound = receipt.data;
  if (
    bound.leaseId !== window.leaseId ||
    bound.credentialVersion !== window.credentialVersion ||
    bound.priorCursor !== window.priorCursor ||
    bound.updatedAfter !== window.updatedAfter ||
    bound.updatedBefore !== window.updatedBefore ||
    !exactScope(window.scope, bound.scope)
  )
    return null;

  const pending: JumiaOrder[] = [];
  for (const [index, order] of orders.entries()) {
    const member = bound.members[index];
    const expected = window.members[index];
    if (
      !member ||
      !expected ||
      member.orderId !== expected.orderId ||
      member.updatedAt !== expected.updatedAt ||
      member.listingFingerprint !== expected.listingFingerprint ||
      member.totalItems !== expected.totalItems
    )
      return null;
    if (member.status === 'pending') pending.push(order);
  }
  return pending;
}

export async function getPendingJumiaWindowOrders({
  client,
  binding,
  attest,
  signal,
  requireLive,
}: {
  client: JumiaOrderReadClient;
  binding: BoundWindow;
  attest: AttestJumiaOrderWindow;
  signal: AbortSignal;
  requireLive: () => void;
}): Promise<JumiaOrder[] | null> {
  const { scope, priorCursor, updatedBefore } = binding;
  const upperMs = Date.parse(updatedBefore);
  const updatedAfter = getJumiaSyncLowerBound(priorCursor, upperMs);
  const lowerMs = Date.parse(updatedAfter);
  const filters = {
    updatedAfter,
    updatedBefore,
    size: 100,
    ...getJumiaOrderQueryFilters(scope),
  };
  if (!isBoundedJumiaStorageKey(priorCursor)) return null;
  const orders: JumiaOrder[] = [];
  const seenPageTokens = new Set<string>();
  // Never carry a provider token across leases; each re-attestation starts here.
  let nextToken: string | undefined;
  for (let pages = 1; ; pages++) {
    requireLive();
    const page = await getOrders(client, { ...filters, nextToken });
    // One extra distinct member proves overflow, not traversal completion.
    orders.push(
      ...page.orders.slice(0, MAX_ORDER_LEASE_MEMBERS + 1 - orders.length)
    );
    if (page.isLastPage) {
      if (page.nextToken !== null) return null;
      break;
    }
    if (
      !page.nextToken ||
      !jumiaPreflightCursorSchema.safeParse(page.nextToken).success ||
      seenPageTokens.has(page.nextToken)
    )
      return null;
    // The read cap prevents another request, not reporting validated overflow.
    if (orders.length > MAX_ORDER_LEASE_MEMBERS) break;
    if (pages >= MAX_PAGES) return null;
    seenPageTokens.add(page.nextToken);
    nextToken = page.nextToken;
  }

  const orderIds = new Set<string>();
  const members = [];
  let childCount = 0;
  let unsupportedChildCount = false;
  for (const order of orders) {
    if (!isBoundedJumiaStorageKey(order.updatedAt)) return null;
    const updatedMs = Date.parse(order.updatedAt);
    if (
      !Number.isFinite(updatedMs) ||
      updatedMs < lowerMs ||
      updatedMs > upperMs ||
      // Date.parse honors offsets but truncates sub-millisecond precision.
      // Both SQL bounds are whole seconds; only equality at the upper bound
      // can incorrectly admit an instant with a positive fractional part.
      (updatedMs === upperMs && /\.\d*[1-9]/.test(order.updatedAt)) ||
      !isBoundedJumiaStorageKey(order.id) ||
      orderIds.has(order.id) ||
      order.country.code !== scope.countryCode ||
      order.shopIds.length !== 1 ||
      order.shopIds[0] !== scope.shopId
    )
      return null;
    orderIds.add(order.id);
    childCount += order.totalItems;
    if (order.totalItems < 1 || order.totalItems > MAX_ITEMS_PER_ORDER)
      unsupportedChildCount = true;
    members.push(
      Object.freeze({
        orderId: order.id,
        updatedAt: order.updatedAt,
        listingFingerprint: listingFingerprint(order),
        totalItems: order.totalItems,
      })
    );
  }

  const window = Object.freeze({
    ...binding,
    updatedAfter,
    members: Object.freeze(members),
  });
  requireLive();
  const receipt = await attest(window, signal);
  requireLive();
  if (
    orders.length > MAX_ORDER_LEASE_MEMBERS ||
    childCount > MAX_ORDER_LEASE_ITEMS ||
    unsupportedChildCount
  )
    return null;
  return pendingFromReceipt(window, orders, receipt);
}
