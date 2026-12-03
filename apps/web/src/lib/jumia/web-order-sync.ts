import 'server-only';
import type { JumiaOrder, JumiaOrderItem } from '@/schemas/jumia';
import { jumiaPreflightCursorSchema } from '@/schemas/jumia/preflight-cursor';
import type { JumiaEnvironment } from './helpers';
import { getJumiaOrderQueryFilters } from './order-query-filters';
import {
  buildJumiaCacheRow,
  getJumiaSyncLowerBound,
  type JumiaCacheRow,
  readOrderSyncEnabled,
  readStockSyncEnabled,
} from './order-sync-mappers';
import { getOrderItems, getOrders, MAX_PAGES } from './orders';
import type {
  JumiaWebOrderCredential,
  JumiaWebOrderCredentialScope,
} from './web-order-sync-credential';
import {
  isBoundedJumiaStorageKey,
  isJumiaOrderUuid,
  type SelectActiveJumiaOrderIntegrations,
  selectWebOrderSyncRows,
} from './web-order-sync-selection';
import {
  createJumiaWebOrderSyncTransport,
  type JumiaWebOrderSyncTransportPorts,
} from './web-order-sync-transport';

type WebJobScope = { environment: JumiaEnvironment; signal: AbortSignal };
// The SQL finish operation cannot attest a larger lease manifest.
const MAX_ORDER_LEASE_MEMBERS = 1_000;
type Selection = Awaited<ReturnType<typeof selectWebOrderSyncRows>>[number];
/** No generic DB, caller-selected operations, production defaults, or notification replay.
 * Each implementation must revalidate its live lease (including tenant/shop,
 * grant revision, original cursor and the observed order) at the point of use. */
type OrderPorts = Pick<
  JumiaWebOrderSyncTransportPorts,
  'reserveVendorSlot' | 'sendVendorRead'
> & {
  selectActiveIntegrations: SelectActiveJumiaOrderIntegrations;
  loadCredential: (
    scope: JumiaWebOrderCredentialScope,
    signal: AbortSignal,
    leaseId: string,
    version: string
  ) => Promise<JumiaWebOrderCredential | null>;
  /** Future atomic persistence of the exact external order plus items. */
  persistCanonicalOrderAndItems: (
    leaseId: string,
    order: JumiaOrder,
    items: JumiaOrderItem[],
    signal: AbortSignal
  ) => Promise<{ canonicalId: string; jumiaOrderId: string } | null>;
  write_jumia_order_scheduler_cache: (
    args: { p_lease_id: string; p_cache: JumiaCacheRow },
    signal: AbortSignal
  ) => Promise<boolean>;
  /** A confirmed earlier delivery or a durable one-shot claim. Only the claim
   * holder can send. Unknown receipt/partial delivery must stay held across runs. */
  claimOrderNotification: (
    leaseId: string,
    jumiaOrderId: string,
    canonicalId: string,
    signal: AbortSignal
  ) => Promise<
    | { status: 'delivered' }
    | {
        status: 'claimed';
        sendAndRecordOnce: (signal: AbortSignal) => Promise<boolean>;
      }
    | null
  >;
  finish_jumia_order_scheduler_cursor: (
    args: { p_lease_id: string; p_last_sync_at: string },
    signal: AbortSignal
  ) => Promise<boolean>;
};

async function processSelection(
  selected: Selection,
  ports: OrderPorts,
  signal: AbortSignal,
  createClient: ReturnType<typeof createJumiaWebOrderSyncTransport>
) {
  const { row, scope, leaseId, credentialVersion, checkpoint, expiresAt } =
    selected;
  // Reopening a seven-day initial lookback under a new lease can age out
  // an unconfirmed import. Bootstrap requires a separately durable floor.
  if (row.last_sync_at === null) return false;
  const requireLive = () => {
    signal.throwIfAborted();
    if (Date.now() >= expiresAt) throw Error('Expired Jumia order lease');
  };
  requireLive();
  const credential = await ports.loadCredential(
    scope,
    signal,
    leaseId,
    credentialVersion
  );
  requireLive();
  if (
    !credential?.scope ||
    !Number.isSafeInteger(credential.tokenExpiresAt) ||
    credential.version !== credentialVersion ||
    credential.scope.integrationId !== scope.integrationId ||
    credential.scope.merchantId !== scope.merchantId ||
    credential.scope.shopId !== scope.shopId ||
    credential.scope.countryCode !== scope.countryCode ||
    credential.scope.marketplaceKey !== scope.marketplaceKey ||
    credential.scope.authorizationId !== scope.authorizationId ||
    credential.scope.environment !== scope.environment
  )
    return false;
  const client = createClient({ ...credential, scope }, signal);
  const upperMs = Date.parse(checkpoint);
  const lower = getJumiaSyncLowerBound(row.last_sync_at, upperMs);
  const lowerMs = Date.parse(lower);
  const filters = {
    updatedAfter: lower,
    updatedBefore: checkpoint,
    size: 100,
    ...getJumiaOrderQueryFilters(scope),
  };
  const orders: JumiaOrder[] = [];
  const seenPageTokens = new Set<string>();
  let nextToken: string | undefined;
  for (let pages = 1; ; pages++) {
    requireLive();
    const page = await getOrders(client, { ...filters, nextToken });
    if (orders.length + page.orders.length > MAX_ORDER_LEASE_MEMBERS)
      return false;
    orders.push(...page.orders);
    if (page.isLastPage) {
      if (page.nextToken !== null) return false;
      break;
    }
    if (
      !page.nextToken ||
      !jumiaPreflightCursorSchema.safeParse(page.nextToken).success ||
      seenPageTokens.has(page.nextToken) ||
      pages >= MAX_PAGES
    )
      return false;
    seenPageTokens.add(page.nextToken);
    nextToken = page.nextToken;
  }
  requireLive();
  const orderIds = new Set<string>();
  for (const order of orders) {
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
      return false;
    orderIds.add(order.id);
  }
  for (const order of orders) {
    requireLive();
    const { items, orderNumber } = await getOrderItems(client, order.id);
    requireLive();
    if (
      orderNumber !== order.number ||
      !items.length ||
      items.length !== order.totalItems ||
      new Set(items.map((item) => item.id)).size !== items.length ||
      items.some(
        (item) =>
          item.shopId !== scope.shopId ||
          item.country.code !== scope.countryCode
      )
    )
      return false;
    const canonical = await ports.persistCanonicalOrderAndItems(
      leaseId,
      order,
      items,
      signal
    );
    requireLive();
    if (
      !canonical ||
      canonical.jumiaOrderId !== order.id ||
      !isJumiaOrderUuid(canonical.canonicalId)
    )
      return false;
    const cache = buildJumiaCacheRow(
      row,
      order,
      items,
      undefined,
      canonical.canonicalId
    );
    // The SQL write preserves an existing notification marker, atomically
    // rejects foreign ownership, and rechecks that the canonical ID is ours.
    if (
      (await ports.write_jumia_order_scheduler_cache(
        { p_lease_id: leaseId, p_cache: cache },
        signal
      )) !== true
    )
      return false;
    requireLive();
    const claim = await ports.claimOrderNotification(
      leaseId,
      order.id,
      canonical.canonicalId,
      signal
    );
    requireLive();
    if (
      claim?.status !== 'delivered' &&
      (claim?.status !== 'claimed' ||
        (await claim.sendAndRecordOnce(signal)) !== true)
    )
      return false;
  }
  requireLive();
  // One invocation only; a thrown/lost/stale acknowledgement is never
  // retried as either success or an error stamp. SQL must also attest the page.
  return (
    (await ports.finish_jumia_order_scheduler_cursor(
      { p_lease_id: leaseId, p_last_sync_at: checkpoint },
      signal
    )) === true
  );
}

export async function runJumiaWebOrderSync(
  { environment, signal }: WebJobScope,
  ports: OrderPorts
) {
  if (
    (environment !== 'staging' && environment !== 'production') ||
    signal.aborted ||
    (
      [
        'selectActiveIntegrations',
        'loadCredential',
        'persistCanonicalOrderAndItems',
        'write_jumia_order_scheduler_cache',
        'claimOrderNotification',
        'finish_jumia_order_scheduler_cursor',
        'reserveVendorSlot',
        'sendVendorRead',
      ] as const
    ).some((name) => typeof ports[name] !== 'function')
  )
    throw Error('Jumia Web order sync is unavailable');
  let selections: Selection[];
  try {
    selections = await selectWebOrderSyncRows(
      ports.selectActiveIntegrations,
      environment,
      signal
    );
  } catch {
    if (signal.aborted) return { failed: true, stockHeld: 0 };
    throw Error('Jumia Web order selection unavailable');
  }
  let failed = false;
  // Share pacing across the batch; each selected client gets the earlier
  // lease deadline. The storage role has no OAuth refresh authority.
  const createClient = createJumiaWebOrderSyncTransport(environment, signal, {
    reserveVendorSlot: ports.reserveVendorSlot,
    sendVendorRead: ports.sendVendorRead,
  });
  for (const selection of selections) {
    if (signal.aborted) break;
    if (!readOrderSyncEnabled(selection.row.sync_config)) continue;
    try {
      const remaining = selection.expiresAt - Date.now();
      if (
        remaining <= 0 ||
        !(await processSelection(
          selection,
          ports,
          AbortSignal.any([signal, AbortSignal.timeout(remaining)]),
          createClient
        ))
      )
        failed = true;
    } catch {
      failed = true;
    }
  }
  return {
    failed: failed || signal.aborted,
    stockHeld: selections.filter((s) => readStockSyncEnabled(s.row.sync_config))
      .length,
  };
}
