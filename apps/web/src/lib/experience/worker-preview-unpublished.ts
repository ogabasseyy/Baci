import { isProductVariantPurchasable } from '@baci/shared/lib/is-product-variant-purchasable';
import {
  extractPrimaryProductImage,
  formatCanonicalVariantLabel,
  mapPreviewAssetUrl,
} from './worker-preview-html';
import {
  executeBoundedPageQuery,
  isPreviewDeadlineReached,
  type PaginatableQueryLike,
  withQueryAbortSignal,
} from './worker-preview-query-abort';

interface OwnerTableBuilder extends PaginatableQueryLike {
  select: (cols: string) => OwnerTableBuilder;
  eq: (col: string, val: unknown) => OwnerTableBuilder;
  order?: (col: string, opts?: { ascending?: boolean }) => OwnerTableBuilder;
}

interface OwnerSupabaseClientLike {
  from: (table: string) => OwnerTableBuilder;
  rpc: (
    fn: string,
    args: Record<string, unknown>
  ) => PromiseLike<{ data: unknown; error: unknown }>;
}

const trimStr = (raw: unknown): string =>
  typeof raw === 'string' ? raw.trim() : '';
const parseFiniteNumber = (raw: unknown): number | undefined => {
  const n =
    typeof raw === 'number' ? raw : trimStr(raw) ? Number(raw) : Number.NaN;
  return Number.isFinite(n) ? n : undefined;
};

interface LoadedDraftMeta {
  manageStock: boolean | null;
  hasVariants: boolean;
  stockScalar: number;
  inventoryPolicy: string | null;
}

const VARIANT_RPC_ROW_LIMIT = 1000;

async function loadDraftVariantRows(
  db: OwnerSupabaseClientLike,
  productIds: readonly string[],
  deadlineAt: number,
  signal?: AbortSignal
): Promise<{ rows: unknown[]; cappedIds: Set<string> } | null> {
  const result = { rows: [] as unknown[], cappedIds: new Set<string>() };
  const pending = [productIds];
  while (pending.length > 0) {
    const ids = pending.pop();
    if (!ids?.length || isPreviewDeadlineReached(deadlineAt, signal))
      return null;
    const response = await withQueryAbortSignal(
      db.rpc('get_storefront_product_variants', { p_product_ids: ids }),
      signal
    );
    if (!response || response.error || !Array.isArray(response.data)) {
      return null;
    }
    if (response.data.length < VARIANT_RPC_ROW_LIMIT) {
      result.rows.push(...response.data);
    } else if (ids.length === 1) {
      for (const id of ids) result.cappedIds.add(id);
    } else {
      // A response at the PostgREST limit may be truncated. Split whole
      // product groups so any accepted product has its full variant set.
      const midpoint = Math.floor(ids.length / 2);
      pending.push(ids.slice(midpoint), ids.slice(0, midpoint));
    }
  }
  return result;
}

export async function enrichUnpublishedOwnerDraftProducts(options: {
  merchantId: string;
  byId: Map<string, Record<string, unknown>>;
  currency?: string;
  assetEntries?: Readonly<Record<string, string>>;
  supabase?: unknown;
  deadlineAt: number;
  signal?: AbortSignal;
}): Promise<{ complete: boolean }> {
  const { merchantId, byId, currency, supabase, deadlineAt, signal } = options;
  const assetEntries = options.assetEntries ?? {};
  const cand = supabase as Partial<OwnerSupabaseClientLike> | undefined;
  const db =
    cand && typeof cand.from === 'function' && typeof cand.rpc === 'function'
      ? (cand as OwnerSupabaseClientLike)
      : null;
  if (!db) return { complete: false };
  try {
    const pageSize = 100;
    const loadedRows = new Map<string, LoadedDraftMeta>();
    let catalogComplete = false;
    let cappedOverflow = false;
    for (let page = 0; page < 6; page++) {
      if (isPreviewDeadlineReached(deadlineAt, signal))
        return { complete: false };
      const base = db
        .from('products')
        .select(
          'id, name, slug, sku, brand, condition, description, meta_description, price, images, stock, stock_quantity, manage_stock, has_variants, inventory_tracking_policy, category_id, is_parent, parent_product_id'
        )
        .eq('merchant_id', merchantId)
        .eq('status', 'active');
      const ordered =
        typeof base.order === 'function'
          ? base.order('id', { ascending: true })
          : base;
      const res = await executeBoundedPageQuery(
        ordered,
        page * pageSize,
        pageSize,
        signal
      );
      if (!res || res.error || !Array.isArray(res.data))
        return { complete: false };
      for (const raw of res.data) {
        if (!raw || typeof raw !== 'object') continue;
        const r = raw as Record<string, unknown>;
        if (r.is_parent !== true && r.parent_product_id != null) continue;
        const id = typeof r.id === 'string' ? r.id : '';
        if (!id) continue;
        if (!byId.has(id) && byId.size >= 512) {
          cappedOverflow = true;
          continue;
        }
        const prev = byId.get(id) ?? {};
        const price = parseFiniteNumber(r.price) ?? Number(prev.price ?? 0);
        const manageStock =
          typeof r.manage_stock === 'boolean' ? r.manage_stock : null;
        const stockScalar = Math.max(
          parseFiniteNumber(r.stock_quantity) ?? 0,
          parseFiniteNumber(r.stock) ?? 0
        );
        const hasVariants = r.has_variants === true;
        loadedRows.set(id, {
          manageStock,
          hasVariants,
          stockScalar,
          inventoryPolicy: trimStr(r.inventory_tracking_policy) || null,
        });
        const prevVars = Array.isArray(prev.variants) ? prev.variants : [];
        const avail = hasVariants
          ? prevVars.some((v) =>
              Boolean((v as { available?: unknown })?.available)
            )
          : manageStock === false
            ? true
            : stockScalar > 0;
        const nameStr =
          typeof r.name === 'string' ? r.name : trimStr(prev.name);
        const shortSpecs =
          trimStr(r.meta_description) || trimStr(r.description) || nameStr;
        const sku = trimStr(r.sku);
        const brand = trimStr(r.brand);
        const condition = trimStr(r.condition);
        const rowCurrency =
          trimStr(prev.currency) || trimStr(currency) || undefined;
        const prevImg =
          prev.image && typeof prev.image === 'object'
            ? (prev.image as Record<string, unknown>)
            : undefined;
        const extractedImg = extractPrimaryProductImage(r.images, nameStr);
        const imageUrl = mapPreviewAssetUrl(
          extractedImg?.url || prev.imageUrl,
          extractedImg ? undefined : prevImg?.assetId,
          assetEntries
        );
        const imageAlt =
          extractedImg?.alt || trimStr(prev.imageAlt) || nameStr || undefined;
        byId.set(id, {
          ...prev,
          ...(extractedImg ? { image: null } : {}),
          id,
          slug: trimStr(r.slug) || prev.slug || id,
          name: nameStr,
          price,
          priceNgn: price,
          ...(rowCurrency ? { currency: rowCurrency } : {}),
          available: avail,
          inStock: avail,
          ...(hasVariants ? { has_variants: true, requiresVariant: true } : {}),
          ...(imageUrl ? { imageUrl } : {}),
          ...(imageAlt ? { imageAlt } : {}),
          ...(sku ? { sku } : {}),
          ...(brand ? { brand } : {}),
          ...(condition ? { condition } : {}),
          ...(typeof r.description === 'string' && r.description
            ? { description: r.description }
            : {}),
          ...(shortSpecs ? { shortSpecs: shortSpecs.slice(0, 240) } : {}),
          ...(typeof r.category_id === 'string' && r.category_id
            ? { categoryId: r.category_id }
            : {}),
          variants: prevVars,
        });
      }
      if (res.data.length < pageSize) {
        catalogComplete =
          !cappedOverflow &&
          (typeof ordered.range === 'function' || page === 0);
        break;
      }
      if (cappedOverflow || typeof ordered.range !== 'function') break;
    }
    if (loadedRows.size === 0) return { complete: catalogComplete };

    const allIds = [...loadedRows.keys()];
    const batchSize = 50;
    for (let offset = 0; offset < allIds.length; offset += batchSize) {
      if (isPreviewDeadlineReached(deadlineAt, signal))
        return { complete: false };
      const batch = allIds.slice(offset, offset + batchSize);
      const baseIds = batch.filter((id) => !loadedRows.get(id)?.hasVariants);
      const [vRes, bRes] = await Promise.all([
        loadDraftVariantRows(db, batch, deadlineAt, signal),
        baseIds.length > 0
          ? withQueryAbortSignal(
              db.rpc('get_storefront_product_base_inventory', {
                p_product_ids: baseIds,
              }),
              signal
            )
          : Promise.resolve({ data: [], error: null }),
      ]);
      if (!vRes || !bRes || bRes.error || !Array.isArray(bRes.data)) {
        return { complete: false };
      }

      if (vRes.cappedIds.size > 0) catalogComplete = false;

      const baseByProduct = new Map<
        string,
        { effectivePolicy: string | null; availableUnits: number }
      >();
      for (const rawBase of bRes.data) {
        if (!rawBase || typeof rawBase !== 'object') continue;
        const br = rawBase as Record<string, unknown>;
        const pid = trimStr(br.product_id);
        if (pid) {
          baseByProduct.set(pid, {
            effectivePolicy: trimStr(br.effective_policy) || null,
            availableUnits: parseFiniteNumber(br.available_units) ?? 0,
          });
        }
      }

      const grouped = new Map<string, Record<string, unknown>[]>();
      for (const rawVar of vRes.rows) {
        if (!rawVar || typeof rawVar !== 'object') continue;
        const vr = rawVar as Record<string, unknown>;
        const pid = trimStr(vr.product_id);
        const vid = trimStr(vr.id);
        const prod = pid ? byId.get(pid) : undefined;
        const meta = pid ? loadedRows.get(pid) : undefined;
        if (!prod || !meta || !vid) continue;
        const vPrice =
          parseFiniteNumber(vr.price_override) ?? Number(prod.price ?? 0);
        const vAvail = isProductVariantPurchasable(meta.manageStock, {
          stock_quantity: parseFiniteNumber(vr.stock_quantity) ?? 0,
          effective_policy: trimStr(vr.effective_policy) || null,
          available_units: parseFiniteNumber(vr.available_units) ?? 0,
        });
        const attrs =
          vr.attributes &&
          typeof vr.attributes === 'object' &&
          !Array.isArray(vr.attributes)
            ? (vr.attributes as Record<string, unknown>)
            : null;
        const storage = trimStr(attrs?.storage);
        const color = trimStr(attrs?.color);
        const sku = trimStr(vr.sku);
        const list = grouped.get(pid) ?? [];
        list.push({
          id: vid,
          label: formatCanonicalVariantLabel(vr.attributes, vr.condition),
          price: vPrice,
          priceNgn: vPrice,
          available: vAvail,
          inStock: vAvail,
          ...(sku ? { sku } : {}),
          ...(storage ? { storage } : {}),
          ...(color ? { color } : {}),
        });
        grouped.set(pid, list);
      }

      for (const pid of batch) {
        if (vRes.cappedIds.has(pid)) continue;
        const prod = byId.get(pid);
        const meta = loadedRows.get(pid);
        if (!prod || !meta) continue;
        const vars = grouped.get(pid) ?? [];
        if (vars.length > 0 || meta.hasVariants) {
          const anyAvail = vars.some((v) => v.available === true);
          if (vars.length > 0) prod.variants = vars;
          prod.has_variants = true;
          prod.requiresVariant = true;
          prod.available = anyAvail;
          prod.inStock = anyAvail;
        } else {
          const baseInv = baseByProduct.get(pid);
          const policy = baseInv?.effectivePolicy ?? meta.inventoryPolicy;
          const avail =
            policy === 'serialized_strict'
              ? (baseInv?.availableUnits ?? 0) > 0
              : policy === 'serialized_then_unlimited' ||
                  meta.manageStock === false
                ? true
                : meta.stockScalar > 0;
          prod.available = avail;
          prod.inStock = avail;
        }
      }
    }
    return { complete: catalogComplete };
  } catch {
    return { complete: false };
  }
}
