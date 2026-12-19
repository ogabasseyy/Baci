import type { SupabaseClient } from '@supabase/supabase-js';
import { getJumiaOrderQueryFilters } from '@/lib/jumia/order-query-filters';
import type { JumiaOrderSyncResult } from '@/lib/jumia/order-sync-result';
import type {
  getAllOrders,
  getOrderItems,
  JumiaOrderReadClient,
} from '@/lib/jumia/orders';
import { logger } from '@/lib/logger';
import { listingFailure, persistCursor } from './order-sync-cursor-persistence';
import {
  formatJumiaOrderTimestamp,
  getJumiaSyncLowerBound,
  type MarketplaceIntegrationRow,
  readOrderSyncEnabled,
} from './order-sync-mappers';
import {
  enqueueJumiaNotification,
  getJumiaNotificationAttemptKey,
  sendJumiaOrderNotification,
} from './order-sync-notifications';
import type {
  buildExistingJumiaCacheEntry,
  buildSyncedJumiaCacheRow,
  JumiaOrderNotifier,
  loadExistingCanonicalOrders,
  loadExistingJumiaOrders,
  upsertCanonicalOrder,
} from './order-sync-operations';
import {
  clearFullFailureState,
  readFullFailureState,
  withFullFailureState,
} from './order-sync-state';

const INITIAL_SYNC_CURSOR = 'initial-sync';

export type SyncUpdatePayload = Partial<{ last_sync_at: string }> & {
  sync_config: Record<string, unknown>;
  sync_error: string | null;
};

export type SyncJumiaOrderIntegrationDependencies = Readonly<{
  commitSelectedCursor?: (
    row: MarketplaceIntegrationRow,
    patch: SyncUpdatePayload | { sync_error: string }
  ) => Promise<boolean>;
  createClient: (
    supabase: SupabaseClient,
    merchantId: string,
    integrationId: string,
    selected: MarketplaceIntegrationRow
  ) => Promise<JumiaOrderReadClient>;
  getAllOrders: typeof getAllOrders;
  getOrderItems: typeof getOrderItems;
  buildExistingJumiaCacheEntry: typeof buildExistingJumiaCacheEntry;
  buildSyncedJumiaCacheRow: typeof buildSyncedJumiaCacheRow;
  loadExistingCanonicalOrders: typeof loadExistingCanonicalOrders;
  loadExistingJumiaOrders: typeof loadExistingJumiaOrders;
  notifySyncedJumiaOrder: JumiaOrderNotifier;
  upsertCanonicalOrder: typeof upsertCanonicalOrder;
}>;

export class JumiaSyncCursorUpdateError extends Error {
  constructor(
    message: string,
    readonly syncUpdate: SyncUpdatePayload
  ) {
    super(message);
    this.name = 'JumiaSyncCursorUpdateError';
    Object.setPrototypeOf(this, JumiaSyncCursorUpdateError.prototype);
  }
}

export async function syncJumiaOrderIntegration(
  supabase: SupabaseClient,
  selectedIntegration: MarketplaceIntegrationRow,
  result: JumiaOrderSyncResult,
  dependencies: SyncJumiaOrderIntegrationDependencies,
  signal?: AbortSignal
) {
  let integration = selectedIntegration;
  if (signal?.aborted || !readOrderSyncEnabled(integration.sync_config)) return;

  const syncStartedAt = formatJumiaOrderTimestamp(new Date());
  const syncLowerBound = getJumiaSyncLowerBound(integration.last_sync_at);
  if (
    integration.last_sync_at !== null &&
    !(Date.parse(integration.last_sync_at) <= Date.parse(syncStartedAt))
  )
    throw new Error('Invalid or future Jumia sync cursor');
  // Pin the first legacy window before even token acquisition can fail.
  if (!dependencies.commitSelectedCursor && integration.last_sync_at === null) {
    await persistCursor(supabase, integration, {
      last_sync_at: syncLowerBound,
    });
    integration = { ...integration, last_sync_at: syncLowerBound };
    if (signal?.aborted) return;
  }
  const client = await dependencies.createClient(
    supabase,
    integration.merchant_id,
    integration.id,
    integration
  );
  if (signal?.aborted) return;
  const orderErrorsBefore = result.orderErrors;
  let syncedAnyOrder = false;
  const attemptedNotificationKeys = new Set<string>();
  let orders: Awaited<ReturnType<typeof getAllOrders>>;
  try {
    orders = await dependencies.getAllOrders(client, {
      updatedAfter: syncLowerBound,
      updatedBefore: syncStartedAt,
      size: 100,
      ...getJumiaOrderQueryFilters({
        shopId: integration.shop_id ?? 'oauth',
        countryCode: integration.country_code,
        marketplaceKey: integration.marketplace_key,
      }),
    });
  } catch (error) {
    const message = listingFailure(error);
    if (!signal?.aborted && !dependencies.commitSelectedCursor) {
      await persistCursor(supabase, integration, { sync_error: message });
    }
    throw new Error(message);
  }
  if (signal?.aborted) return;

  const existingJumiaOrders = await dependencies.loadExistingJumiaOrders(
    supabase,
    integration.merchant_id,
    orders.map((order) => order.id)
  );
  if (signal?.aborted) return;
  const canonicalOrders = await dependencies.loadExistingCanonicalOrders(
    supabase,
    integration.merchant_id,
    orders.map((order) => order.id)
  );

  for (const order of orders) {
    if (signal?.aborted) return;
    try {
      const existingJumia = existingJumiaOrders.get(order.id);
      const existingCanonical = canonicalOrders.get(order.id);
      const notificationKey = getJumiaNotificationAttemptKey(
        integration.merchant_id,
        order.id
      );
      const shouldNotify =
        existingJumia?.notification_sent !== true &&
        !attemptedNotificationKeys.has(notificationKey);
      const items = (await dependencies.getOrderItems(client, order.id)).items;
      if (signal?.aborted) return;

      const canonicalOrder = await dependencies.upsertCanonicalOrder(
        supabase,
        integration,
        order,
        items,
        existingCanonical
      );
      // A canonical write and its items/cleanup finish as one existing unit.
      if (signal?.aborted) return;
      canonicalOrders.set(order.id, canonicalOrder);

      const cacheRow = dependencies.buildSyncedJumiaCacheRow(
        integration,
        order,
        items,
        existingJumia,
        canonicalOrder.id
      );
      if (shouldNotify && (!existingJumia || existingJumia.manual_origin)) {
        await enqueueJumiaNotification(
          supabase,
          integration.merchant_id,
          integration.id,
          cacheRow.jumia_shop_id,
          order.id
        );
        if (signal?.aborted) return;
      }
      const { error: cacheError } = await supabase
        .from('jumia_orders')
        .upsert(cacheRow, { onConflict: 'jumia_order_id' });
      if (cacheError) {
        throw new Error(`Failed to cache Jumia order: ${cacheError.message}`);
      }
      if (signal?.aborted) return;
      existingJumiaOrders.set(
        order.id,
        dependencies.buildExistingJumiaCacheEntry(
          order.id,
          existingJumia?.notification_sent ?? false,
          canonicalOrder.id
        )
      );

      if (existingCanonical) result.canonicalUpdated += 1;
      else result.canonicalCreated += 1;

      if (shouldNotify) {
        await sendJumiaOrderNotification(supabase, {
          merchantId: integration.merchant_id,
          integrationId: integration.id,
          shopId: cacheRow.jumia_shop_id,
          historical: !!existingJumia && !existingJumia.manual_origin,
          order,
          canonicalOrderId: canonicalOrder.id,
          notificationKey,
          attemptedNotificationKeys,
          existingJumiaOrders,
          signal,
          notifySyncedJumiaOrder: dependencies.notifySyncedJumiaOrder,
          buildExistingJumiaCacheEntry:
            dependencies.buildExistingJumiaCacheEntry,
          onNotified: () => {
            result.notified += 1;
          },
        });
      }

      result.synced += 1;
      syncedAnyOrder = true;
    } catch (error) {
      if (signal?.aborted) return;
      const message = error instanceof Error ? error.message : 'Unknown error';
      result.orderErrors += 1;
      result.errors.push(`${integration.merchant_id}/${order.id}: ${message}`);
      logger.error({
        message: 'Failed to process Jumia order during sync',
        merchantId: integration.merchant_id,
        integrationId: integration.id,
        jumiaOrderId: order.id,
        error,
      });
    }
  }

  // Earlier completed side effects keep their durable markers; retry any
  // unprocessed work from the original cursor on the next run.
  if (signal?.aborted) return;
  const integrationOrderErrors = result.orderErrors - orderErrorsBefore;
  let syncUpdate: SyncUpdatePayload;
  if (integrationOrderErrors === 0) {
    syncUpdate = {
      last_sync_at: syncStartedAt,
      sync_error: null,
      sync_config: clearFullFailureState(integration.sync_config),
    };
  } else if (syncedAnyOrder) {
    syncUpdate = {
      sync_error: `Processed with ${integrationOrderErrors} Jumia order error(s); cursor not advanced`,
      sync_config: clearFullFailureState(integration.sync_config),
    };
  } else {
    // Every order failed: never advance past unpersisted orders. The
    // provider listing paginates the full window, so parking cannot starve
    // newer orders; advancing would permanently drop failed orders older
    // than the overlap window.
    const failureCursor = integration.last_sync_at ?? INITIAL_SYNC_CURSOR;
    const previousFailureState = readFullFailureState(integration.sync_config);
    const fullFailureCount =
      previousFailureState?.cursor === failureCursor
        ? previousFailureState.count + 1
        : 1;
    syncUpdate = {
      // A never-synced integration has no cursor yet: persist this run's
      // lower bound so failures stay retryable. Recomputing a moving
      // seven-day lookback on every run would let an order that stays
      // unprocessable for seven days fall out of the query window.
      ...(integration.last_sync_at ? {} : { last_sync_at: syncLowerBound }),
      sync_error: `All ${integrationOrderErrors} Jumia order(s) failed; cursor not advanced (consecutive full failure ${fullFailureCount} at ${failureCursor}) so failed orders remain retryable`,
      sync_config: withFullFailureState(
        integration.sync_config,
        failureCursor,
        fullFailureCount
      ),
    };
  }

  if (dependencies.commitSelectedCursor) {
    if (!(await dependencies.commitSelectedCursor(integration, syncUpdate))) {
      throw new JumiaSyncCursorUpdateError(
        'Selected Jumia cursor write not confirmed',
        syncUpdate
      );
    }
    return;
  }
  await persistCursor(supabase, integration, syncUpdate);
}
