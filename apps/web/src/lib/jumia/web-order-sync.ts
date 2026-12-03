import 'server-only';
import type { JumiaEnvironment } from './helpers';
import { createJumiaDeadlineClock } from './jumia-deadline-clock';
import { JUMIA_ORDER_READ_SPACING_MS } from './jumia-order-read-spacing';
import {
  buildJumiaCacheRow,
  readOrderSyncEnabled,
  readStockSyncEnabled,
} from './order-sync-mappers';
import { getOrderItems } from './orders';
import type { JumiaWebOrderSyncPorts } from './web-order-sync-ports';
import {
  isJumiaOrderUuid,
  selectWebOrderSyncRows,
} from './web-order-sync-selection';
import { createJumiaWebOrderSyncTransport } from './web-order-sync-transport';
import { getAttestedJumiaWindowOrders } from './web-order-sync-window';

type WebJobScope = { environment: JumiaEnvironment; signal: AbortSignal };
type Selection = Awaited<ReturnType<typeof selectWebOrderSyncRows>>[number];

async function processSelection(
  selected: Selection,
  ports: JumiaWebOrderSyncPorts,
  signal: AbortSignal,
  createClient: ReturnType<typeof createJumiaWebOrderSyncTransport>
) {
  const {
    row,
    scope,
    leaseId,
    credentialVersion,
    priorCursor,
    updatedAfter,
    checkpoint,
    expiresAt,
  } = selected;
  const now = createJumiaDeadlineClock();
  const requireLive = () => {
    signal.throwIfAborted();
    if (now() >= expiresAt) throw Error('Expired Jumia order lease');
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
  const orders = await getAttestedJumiaWindowOrders({
    client,
    binding: {
      leaseId,
      credentialVersion,
      scope,
      priorCursor,
      updatedAfter,
      updatedBefore: checkpoint,
    },
    attest: ports.attestOrderWindow,
    signal,
    requireLive,
  });
  if (orders === null) return false;
  requireLive();
  if (
    orders.length > 1 &&
    now() + (orders.length - 1) * JUMIA_ORDER_READ_SPACING_MS >= expiresAt
  ) {
    await ports.recordNativeOrderReadPressure(leaseId, signal);
    return false;
  }
  // Pending first; before finish sample completed items without redelivery.
  const ordered = [
    ...orders.filter(({ status }) => status === 'pending'),
    ...orders.filter(({ status }) => status === 'completed'),
  ];
  for (const { order, status } of ordered) {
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
    if (status === 'completed') {
      if (
        (await ports.verifyCompletedOrderItems(
          leaseId,
          order,
          items,
          signal
        )) !== true
      )
        return false;
      continue;
    }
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
    // SQL preserves the marker and rechecks exact canonical ownership.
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
  // Never retry a lost or stale finish acknowledgment.
  return (
    (await ports.finish_jumia_order_scheduler_cursor(
      { p_lease_id: leaseId, p_last_sync_at: checkpoint },
      signal
    )) === true
  );
}

export async function runJumiaWebOrderSync(
  { environment, signal }: WebJobScope,
  ports: JumiaWebOrderSyncPorts
) {
  if (
    (environment !== 'staging' && environment !== 'production') ||
    signal.aborted ||
    (
      [
        'selectActiveIntegrations',
        'loadCredential',
        'attestOrderWindow',
        'recordNativeOrderReadPressure',
        'verifyCompletedOrderItems',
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
  // Share pacing across the batch and respect each selected lease deadline.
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
