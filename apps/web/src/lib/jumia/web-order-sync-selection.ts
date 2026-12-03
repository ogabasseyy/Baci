import 'server-only';
import type { JumiaEnvironment } from './helpers';
import type { MarketplaceIntegrationRow } from './order-sync-mappers';
import {
  FULL_FAILURE_SYNC_CONFIG_KEY,
  readFullFailureState,
} from './order-sync-state';
import type { SyncJumiaOrderIntegrationDependencies } from './sync-jumia-order-integration';

type CursorChange = Readonly<{
  sync_error: string | null;
  last_sync_at?: string;
  // Absent preserves the failure marker; null clears only this marker.
  fullFailure?: Readonly<{
    cursor: string;
    count: number;
    updated_at: string;
  }> | null;
}>;
type Selection = Readonly<{
  row: MarketplaceIntegrationRow & { platform: 'jumia'; is_active: true };
  environment: JumiaEnvironment;
  /** Bound by the selector to this tenant, integration, connection and prior
   * cursor/config revision. False or a lost acknowledgement is not replayed. */
  compareAndSetCursor: (
    change: CursorChange,
    signal: AbortSignal
  ) => Promise<boolean>;
}>;
export type SelectActiveJumiaOrderIntegrations = (
  filter: Readonly<{
    platform: 'jumia';
    isActive: true;
    environment: JumiaEnvironment;
  }>,
  signal: AbortSignal
) => Promise<readonly Selection[]>;

/** Only legacy OAuth may represent a connection with no individual shop. */
export function getWebOrderSyncShop(
  row: MarketplaceIntegrationRow
): string | null {
  const shop = row.shop_id;
  if (
    row.connection_method === 'oauth' &&
    row.jumia_authorization_id === null
  ) {
    if (shop === null || shop === 'oauth') return 'oauth';
  } else if (
    row.connection_method !== 'self_authorization' ||
    typeof row.jumia_authorization_id !== 'string' ||
    !row.jumia_authorization_id.trim() ||
    row.jumia_authorization_id !== row.jumia_authorization_id.trim()
  ) {
    return null;
  }
  return typeof shop === 'string' &&
    shop.trim() &&
    shop.trim().toLowerCase() !== 'oauth'
    ? shop
    : null;
}

/** Dormant control-data boundary. No production selector or writer is supplied. */
export async function selectWebOrderSyncRows(
  select: SelectActiveJumiaOrderIntegrations,
  environment: JumiaEnvironment,
  signal: AbortSignal
) {
  const selections = await select(
    { platform: 'jumia', isActive: true, environment },
    signal
  );
  if (!Array.isArray(selections))
    throw new Error('Unavailable Jumia order selection');
  const byId = new Map<string, Selection>();
  const grantOwners = new Map<string, string>();
  for (const selection of selections) {
    const { compareAndSetCursor } = selection;
    const row = { ...selection.row };
    if (
      selection.environment !== environment ||
      row?.platform !== 'jumia' ||
      row.is_active !== true ||
      typeof row.id !== 'string' ||
      !row.id.trim() ||
      typeof row.merchant_id !== 'string' ||
      !row.merchant_id.trim() ||
      getWebOrderSyncShop(row) === null ||
      byId.has(row.id) ||
      typeof compareAndSetCursor !== 'function'
    ) {
      throw new Error('Invalid Jumia order selection');
    }
    // A consistent batch does not attest database ownership; the future
    // selector must still bind its grant to the current merchant and shop.
    if (row.connection_method === 'self_authorization') {
      const grant = row.jumia_authorization_id.toLowerCase();
      const owner = grantOwners.get(grant);
      if (owner !== undefined && owner !== row.merchant_id)
        throw new Error('Conflicting Jumia grant selection');
      grantOwners.set(grant, row.merchant_id);
    }
    byId.set(row.id, {
      row: Object.freeze({
        ...row,
        sync_config: structuredClone(row.sync_config),
      }),
      environment,
      compareAndSetCursor,
    });
  }
  const commit: NonNullable<
    SyncJumiaOrderIntegrationDependencies['commitSelectedCursor']
  > = async (row, patch) => {
    const selection = byId.get(row.id);
    if (
      !selection ||
      selection.row.merchant_id !== row.merchant_id ||
      signal.aborted
    )
      return false;
    // Consume even if serialization, cancellation, or acknowledgement fails.
    byId.delete(row.id);
    try {
      let fullFailure: CursorChange['fullFailure'];
      if ('sync_config' in patch) {
        fullFailure = null;
        const raw = patch.sync_config[FULL_FAILURE_SYNC_CONFIG_KEY];
        if (raw !== undefined) {
          const parsed = readFullFailureState(patch.sync_config);
          if (
            !parsed ||
            !raw ||
            typeof raw !== 'object' ||
            !('updated_at' in raw) ||
            typeof raw.updated_at !== 'string'
          )
            return false;
          fullFailure = { ...parsed, updated_at: raw.updated_at };
        }
      }
      return (
        (await selection.compareAndSetCursor(
          {
            sync_error: patch.sync_error,
            ...('last_sync_at' in patch
              ? { last_sync_at: patch.last_sync_at }
              : {}),
            ...(fullFailure === undefined ? {} : { fullFailure }),
          },
          signal
        )) === true
      );
    } catch {
      return false;
    }
  };
  return { rows: Array.from(byId.values(), ({ row }) => row), commit };
}
