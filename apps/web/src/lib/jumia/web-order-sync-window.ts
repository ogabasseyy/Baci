import 'server-only';
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { stableStringify } from '@/lib/stable-stringify';
import type { JumiaOrder } from '@/schemas/jumia';
import { jumiaPreflightCursorSchema } from '@/schemas/jumia/preflight-cursor';
import { getJumiaOrderQueryFilters } from './order-query-filters';
import { getOrders, type JumiaOrderReadClient, MAX_PAGES } from './orders';
import {
  getJumiaOAuthOrderQueryFilters,
  getJumiaScopedOAuthOrderCountry,
} from './web-order-oauth-scope';
import {
  isExactJumiaWebOrderScope,
  type JumiaWebOrderCredentialScope,
} from './web-order-sync-credential';
import {
  isBoundedJumiaStorageKey,
  validJumiaIssuedOrderRange,
} from './web-order-sync-selection';

// The SQL finish operation cannot attest a larger lease manifest.
export const MAX_ORDER_LEASE_MEMBERS = 1_000;
export const MAX_ORDER_LEASE_ITEMS = 10_000;
export const MAX_ITEMS_PER_ORDER = 128;

type BoundWindow = Readonly<{
  leaseId: string;
  credentialVersion: string;
  scope: JumiaWebOrderCredentialScope;
  priorCursor: string;
  updatedAfter: string;
  updatedBefore: string;
}>;
type OrderWindow = BoundWindow &
  Readonly<{
    members: readonly Readonly<{
      orderId: string;
      updatedAt: string;
      listingFingerprint: string;
      totalItems: number;
      countryCode?: string;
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
    oauthAuthority: z.unknown().optional(),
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
      countryCode: z.string().optional(),
      status: z.enum(['pending', 'completed']),
    })
  ),
});

export function getJumiaOrderListingFingerprint(order: JumiaOrder): string {
  // Hash the entire parsed listing, including nested and optional fields, so
  // updating a mapper cannot silently leave a newly consumed field unbound.
  // v1 uses UTF-8 of a domain separator and stable JSON, not raw wire bytes.
  const digest = createHash('sha256')
    .update('jumia-order-listing/v1\0', 'utf8')
    .update(stableStringify(order), 'utf8')
    .digest('hex');
  return `v1:sha256:${digest}`;
}

export function pinJumiaOrderWindow(window: OrderWindow): OrderWindow | null {
  const upperMs = Date.parse(window.updatedBefore);
  const lowerMs = Date.parse(window.updatedAfter);
  if (
    !validJumiaIssuedOrderRange(
      window.priorCursor,
      window.updatedAfter,
      window.updatedBefore
    )
  )
    return null;
  const ids = new Set<string>();
  for (const { orderId, updatedAt } of window.members) {
    const updatedMs = Date.parse(updatedAt);
    if (
      !isBoundedJumiaStorageKey(orderId) ||
      !isBoundedJumiaStorageKey(updatedAt) ||
      !Number.isFinite(updatedMs) ||
      updatedMs < lowerMs ||
      updatedMs > upperMs ||
      // Date.parse can truncate a positive fractional part at the upper bound.
      (updatedMs === upperMs && /\.\d*[1-9]/.test(updatedAt)) ||
      ids.has(orderId)
    )
      return null;
    ids.add(orderId);
  }
  return Object.freeze({
    ...window,
    scope: Object.freeze({ ...window.scope }),
    members: Object.freeze(
      window.members.map((member) => Object.freeze({ ...member }))
    ),
  });
}

export function getJumiaOrderWindowOverflowReason({ members }: OrderWindow) {
  if (members.length > MAX_ORDER_LEASE_MEMBERS) return 'manifest_limit';
  if (
    members.some(
      ({ totalItems }) => totalItems < 1 || totalItems > MAX_ITEMS_PER_ORDER
    )
  )
    return 'member_item_limit';
  if (
    members.reduce((sum, { totalItems }) => sum + totalItems, 0) >
    MAX_ORDER_LEASE_ITEMS
  )
    return 'item_budget';
  return null;
}

export function readJumiaOrderWindowReadyReceipt(
  window: OrderWindow,
  raw: unknown
) {
  if (
    !raw ||
    typeof raw !== 'object' ||
    !('members' in raw) ||
    !Array.isArray(raw.members) ||
    raw.members.length !== window.members.length
  )
    return null;
  const receipt = readyReceipt.safeParse(raw);
  if (!receipt.success) return null;
  const bound = receipt.data;
  const scope = Object.getOwnPropertyDescriptor(raw, 'scope')?.value;
  if (
    bound.leaseId !== window.leaseId ||
    bound.credentialVersion !== window.credentialVersion ||
    bound.priorCursor !== window.priorCursor ||
    bound.updatedAfter !== window.updatedAfter ||
    bound.updatedBefore !== window.updatedBefore ||
    !isExactJumiaWebOrderScope(window.scope, scope)
  )
    return null;

  for (const [index, expected] of window.members.entries()) {
    const member = bound.members[index];
    const country = Object.getOwnPropertyDescriptor(
      raw.members[index],
      'countryCode'
    );
    if (
      !member ||
      member.orderId !== expected.orderId ||
      member.updatedAt !== expected.updatedAt ||
      member.listingFingerprint !== expected.listingFingerprint ||
      member.totalItems !== expected.totalItems ||
      member.countryCode !== expected.countryCode ||
      (expected.countryCode === undefined
        ? Object.hasOwn(member, 'countryCode')
        : !country?.enumerable || country.value !== expected.countryCode)
    )
      return null;
  }
  if (window.scope.oauthAuthority) bound.scope = window.scope;
  return bound;
}

type AttestedOrder = {
  order: JumiaOrder;
  status: 'pending' | 'completed';
  countryCode?: string;
};

export async function getAttestedJumiaWindowOrders({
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
}): Promise<AttestedOrder[] | null> {
  const { scope, priorCursor, updatedAfter, updatedBefore } = binding;
  const { oauthAuthority } = scope;
  const filters = {
    updatedAfter,
    updatedBefore,
    size: 100,
    ...(oauthAuthority
      ? getJumiaOAuthOrderQueryFilters(oauthAuthority)
      : getJumiaOrderQueryFilters(scope)),
  };
  if (!validJumiaIssuedOrderRange(priorCursor, updatedAfter, updatedBefore))
    return null;
  const orders: { order: JumiaOrder; countryCode: string | undefined }[] = [];
  const seenPageTokens = new Set<string>();
  // Never carry a provider token across leases; each re-attestation starts here.
  let nextToken: string | undefined;
  for (let pages = 1; ; pages++) {
    requireLive();
    const page = await getOrders(client, { ...filters, nextToken });
    for (const order of page.orders) {
      const countryCode = oauthAuthority
        ? getJumiaScopedOAuthOrderCountry(oauthAuthority, order)
        : undefined;
      if (oauthAuthority && countryCode === undefined) return null;
      // One extra distinct member proves overflow, not traversal completion.
      if (orders.length <= MAX_ORDER_LEASE_MEMBERS)
        orders.push({ order, countryCode });
    }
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

  const members = [];
  for (const { order, countryCode } of orders) {
    if (
      !isBoundedJumiaStorageKey(order.id) ||
      !isBoundedJumiaStorageKey(order.updatedAt) ||
      (!oauthAuthority &&
        (order.country.code !== scope.countryCode ||
          order.shopIds.length !== 1 ||
          order.shopIds[0] !== scope.shopId))
    )
      return null;
    members.push({
      orderId: order.id,
      updatedAt: order.updatedAt,
      listingFingerprint: getJumiaOrderListingFingerprint(order),
      totalItems: order.totalItems,
      ...(countryCode === undefined ? {} : { countryCode }),
    });
  }
  const window = pinJumiaOrderWindow({ ...binding, members });
  if (!window) return null;
  requireLive();
  const receipt = await attest(window, signal);
  requireLive();
  if (getJumiaOrderWindowOverflowReason(window)) return null;
  const ready = readJumiaOrderWindowReadyReceipt(window, receipt);
  if (!ready) return null;
  const attested: AttestedOrder[] = [];
  for (const [index, { order, countryCode }] of orders.entries()) {
    const member = ready.members[index];
    if (!member) return null;
    attested.push({ order, status: member.status, countryCode });
  }
  return attested;
}
