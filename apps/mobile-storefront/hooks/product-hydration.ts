import { createLogger } from '@/lib/logger';
import { hydrateProductRowsWithBaseInventory } from '@/lib/storefront-product-base-inventory';
import { hydrateProductRowsWithConditionOffers } from '@/lib/storefront-product-offers';
import { hydrateProductRowsWithStorefrontVariants } from '@/lib/storefront-product-variants';
import { isVariantBearingProduct } from './product-variant-state';

const log = createLogger('ProductHydration');

export interface HydratableProductRow extends Record<string, unknown> {
  base_inventory_hydration_failed?: unknown;
  has_condition_offers?: unknown;
  has_variants?: unknown;
  id?: unknown;
  offers?: unknown;
  offers_hydration_failed?: unknown;
  variant_model?: unknown;
  variants?: unknown;
  variants_hydration_failed?: unknown;
}

export function needsVariantHydration(row: HydratableProductRow): boolean {
  return isVariantBearingProduct(row);
}

export function needsBaseInventoryHydration(
  row: HydratableProductRow
): boolean {
  return !isVariantBearingProduct(row);
}

export function needsConditionOffersHydration(
  row: HydratableProductRow
): boolean {
  return row.has_condition_offers === true;
}

export async function hydrateRowsNeedingStorefrontVariants(
  rows: HydratableProductRow[]
): Promise<HydratableProductRow[]> {
  const rowsToHydrate = rows.filter(needsVariantHydration);
  if (rowsToHydrate.length === 0) {
    return rows;
  }

  let hydratedRows: HydratableProductRow[];
  try {
    hydratedRows =
      await hydrateProductRowsWithStorefrontVariants(rowsToHydrate);
  } catch (error) {
    log.warn('Failed to hydrate storefront variants; using original rows', {
      error,
    });
    // Thrown failures (retry exhaustion) must carry the same marker as
    // RPC error results, or exact variant links render a normal PDP
    // with no retry state. Only attempted rows are marked.
    const attemptedIds = new Set(
      rowsToHydrate.map((row) => row.id).filter((id) => typeof id === 'string')
    );
    return rows.map((row) =>
      typeof row.id === 'string' && attemptedIds.has(row.id)
        ? { ...row, variants_hydration_failed: true }
        : row
    );
  }

  const hydratedById = new Map(
    hydratedRows
      .filter((row) => typeof row.id === 'string')
      .map((row) => [row.id as string, row])
  );

  return rows.map((row) => {
    if (typeof row.id !== 'string') {
      return row;
    }

    return hydratedById.get(row.id) ?? row;
  });
}

export async function hydrateRowsNeedingBaseInventory(
  rows: HydratableProductRow[]
): Promise<HydratableProductRow[]> {
  const rowsToHydrate = rows.filter(needsBaseInventoryHydration);
  if (rowsToHydrate.length === 0) {
    return rows;
  }

  let hydratedRows: HydratableProductRow[];
  try {
    hydratedRows = await hydrateProductRowsWithBaseInventory(rowsToHydrate);
  } catch (error) {
    log.warn('Failed to hydrate base inventory; using original rows', {
      error,
    });
    // Thrown failures (retry exhaustion) must carry the same marker as
    // RPC error results, or the PDP renders the stock fallback with no
    // retry state. Only attempted rows are marked.
    const attemptedIds = new Set(
      rowsToHydrate.map((row) => row.id).filter((id) => typeof id === 'string')
    );
    return rows.map((row) =>
      typeof row.id === 'string' && attemptedIds.has(row.id)
        ? { ...row, base_inventory_hydration_failed: true }
        : row
    );
  }

  const hydratedById = new Map(
    hydratedRows
      .filter((row) => typeof row.id === 'string')
      .map((row) => [row.id as string, row])
  );

  return rows.map((row) => {
    if (typeof row.id !== 'string') {
      return row;
    }

    return hydratedById.get(row.id) ?? row;
  });
}

export async function hydrateRowsNeedingConditionOffers(
  rows: HydratableProductRow[]
): Promise<HydratableProductRow[]> {
  const rowsToHydrate = rows.filter(needsConditionOffersHydration);
  if (rowsToHydrate.length === 0) {
    return rows;
  }

  let hydratedRows: HydratableProductRow[];
  try {
    hydratedRows = await hydrateProductRowsWithConditionOffers(rowsToHydrate);
  } catch (error) {
    log.warn('Failed to hydrate condition offers; using original rows', {
      error,
    });
    // Thrown failures (retry exhaustion) must carry the same marker as
    // RPC error results, or exact offer links silently drop the
    // requested offer instead of surfacing retry. Only attempted rows
    // are marked.
    const attemptedIds = new Set(
      rowsToHydrate.map((row) => row.id).filter((id) => typeof id === 'string')
    );
    return rows.map((row) =>
      typeof row.id === 'string' && attemptedIds.has(row.id)
        ? { ...row, offers_hydration_failed: true }
        : row
    );
  }

  const hydratedById = new Map(
    hydratedRows
      .filter((row) => typeof row.id === 'string')
      .map((row) => [row.id as string, row])
  );

  return rows.map((row) => {
    if (typeof row.id !== 'string') {
      return row;
    }

    return hydratedById.get(row.id) ?? row;
  });
}

function mergeHydratedRow(
  base: HydratableProductRow,
  candidates: readonly HydratableProductRow[]
): HydratableProductRow {
  let merged = base;
  let cloned = false;

  for (const candidate of candidates) {
    if (candidate === base) {
      continue;
    }

    for (const [key, value] of Object.entries(candidate)) {
      if (!Object.is(value, base[key])) {
        if (!cloned) {
          merged = { ...base };
          cloned = true;
        }
        merged[key] = value;
      }
    }
  }

  return merged;
}

export async function hydrateProductRows(
  rows: HydratableProductRow[],
  options?: { includeConditionOffers?: boolean }
): Promise<HydratableProductRow[]> {
  if (rows.length === 0) {
    return rows;
  }

  const tasks: Promise<HydratableProductRow[]>[] = [
    hydrateRowsNeedingStorefrontVariants(rows),
    hydrateRowsNeedingBaseInventory(rows),
  ];
  if (options?.includeConditionOffers) {
    tasks.push(hydrateRowsNeedingConditionOffers(rows));
  }

  const results = await Promise.all(tasks);
  const resultMaps = results.map(
    (hydratedSet) =>
      new Map(
        hydratedSet
          .filter(
            (row): row is HydratableProductRow & { id: string } =>
              typeof row.id === 'string'
          )
          .map((row) => [row.id, row])
      )
  );
  return rows.map((row) => {
    if (typeof row.id !== 'string') {
      return row;
    }
    const rowId = row.id;
    return mergeHydratedRow(
      row,
      resultMaps.map((hydratedById) => hydratedById.get(rowId) ?? row)
    );
  });
}
