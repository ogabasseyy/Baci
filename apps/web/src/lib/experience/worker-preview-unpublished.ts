import { isProductVariantPurchasable } from '@baci/shared/lib/is-product-variant-purchasable';

interface OwnerTableBuilder {
  select: (cols: string) => OwnerTableBuilder;
  eq: (col: string, val: unknown) => OwnerTableBuilder;
  order?: (col: string, opts?: { ascending?: boolean }) => OwnerTableBuilder;
  range?: (
    from: number,
    to: number
  ) => PromiseLike<{ data: unknown; error: unknown }>;
  limit: (n: number) => PromiseLike<{ data: unknown; error: unknown }>;
}

interface OwnerSupabaseClientLike {
  from: (table: string) => OwnerTableBuilder;
  rpc: (
    fn: string,
    args: Record<string, unknown>
  ) => PromiseLike<{ data: unknown; error: unknown }>;
}

function parseFiniteNumber(raw: unknown): number | undefined {
  if (typeof raw === 'number' && Number.isFinite(raw)) return raw;
  if (typeof raw !== 'string' || !raw.trim()) return undefined;
  const parsed = Number(raw);
  return Number.isFinite(parsed) ? parsed : undefined;
}

function trimStr(raw: unknown): string {
  return typeof raw === 'string' ? raw.trim() : '';
}

function formatCanonicalVariantLabel(
  attributesRaw: unknown,
  conditionRaw: unknown
): string {
  if (
    attributesRaw &&
    typeof attributesRaw === 'object' &&
    !Array.isArray(attributesRaw)
  ) {
    const parts = Object.entries(attributesRaw as Record<string, unknown>)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([, val]) => trimStr(val))
      .filter(Boolean);
    if (parts.length > 0) return parts.join(' / ');
  }
  return trimStr(conditionRaw) || 'Option';
}

export async function enrichUnpublishedOwnerDraftProducts(options: {
  merchantId: string;
  byId: Map<string, Record<string, unknown>>;
  supabase?: unknown;
  deadlineAt: number;
}): Promise<{ complete: boolean }> {
  const { merchantId, byId, supabase, deadlineAt } = options;
  const db =
    supabase &&
    typeof supabase === 'object' &&
    typeof (supabase as { from?: unknown }).from === 'function' &&
    typeof (supabase as { rpc?: unknown }).rpc === 'function'
      ? (supabase as OwnerSupabaseClientLike)
      : null;
  if (!db) return { complete: false };
  try {
    const pageSize = 100;
    const loadedRows = new Map<
      string,
      {
        manageStock: boolean | null;
        hasVariants: boolean;
        stockScalar: number;
        inventoryPolicy: string | null;
      }
    >();
    let catalogComplete = false;
    for (let page = 0; page < 6; page++) {
      if (Date.now() >= deadlineAt) return { complete: false };
      const base = db
        .from('products')
        .select(
          'id, name, slug, sku, brand, condition, description, meta_description, price, stock, stock_quantity, manage_stock, has_variants, inventory_tracking_policy, category_id, is_parent, parent_product_id'
        )
        .eq('merchant_id', merchantId)
        .eq('status', 'active');
      const ordered =
        typeof base.order === 'function'
          ? base.order('id', { ascending: true })
          : base;
      const res =
        typeof ordered.range === 'function'
          ? await ordered.range(page * pageSize, (page + 1) * pageSize - 1)
          : await ordered.limit(pageSize);
      if (!res || res.error || !Array.isArray(res.data)) {
        return { complete: false };
      }
      for (const raw of res.data) {
        if (!raw || typeof raw !== 'object') continue;
        const r = raw as Record<string, unknown>;
        if (r.is_parent !== true && r.parent_product_id != null) continue;
        const id = typeof r.id === 'string' ? r.id : '';
        if (!id || byId.size >= 512) continue;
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
          inventoryPolicy:
            typeof r.inventory_tracking_policy === 'string'
              ? r.inventory_tracking_policy
              : null,
        });
        const avail = hasVariants
          ? false
          : manageStock === false
            ? true
            : stockScalar > 0;
        const prevVars = Array.isArray(prev.variants) ? prev.variants : [];
        const shortSpecs =
          trimStr(r.meta_description) ||
          trimStr(r.description) ||
          trimStr(r.name);
        const sku = trimStr(r.sku);
        const brand = trimStr(r.brand);
        const condition = trimStr(r.condition);
        byId.set(id, {
          ...prev,
          id,
          slug: trimStr(r.slug) || prev.slug || id,
          name: typeof r.name === 'string' ? r.name : prev.name,
          price,
          priceNgn: price,
          available: avail,
          inStock: avail,
          ...(hasVariants ? { has_variants: true, requiresVariant: true } : {}),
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
      if (byId.size >= 512) return { complete: false };
      if (res.data.length < pageSize) {
        catalogComplete = typeof ordered.range === 'function' || page === 0;
        break;
      }
      if (typeof ordered.range !== 'function') return { complete: false };
    }
    if (!catalogComplete) return { complete: false };
    if (loadedRows.size === 0) return { complete: true };

    const allIds = [...loadedRows.keys()];
    const batchSize = 50;
    for (let offset = 0; offset < allIds.length; offset += batchSize) {
      if (Date.now() >= deadlineAt) return { complete: false };
      const batch = allIds.slice(offset, offset + batchSize);
      const baseIds = batch.filter((id) => !loadedRows.get(id)?.hasVariants);
      const [vRes, bRes] = await Promise.all([
        db.rpc('get_storefront_product_variants', { p_product_ids: batch }),
        baseIds.length > 0
          ? db.rpc('get_storefront_product_base_inventory', {
              p_product_ids: baseIds,
            })
          : Promise.resolve({ data: [], error: null }),
      ]);
      if (
        !vRes ||
        vRes.error ||
        !Array.isArray(vRes.data) ||
        vRes.data.length >= 1000 ||
        !bRes ||
        bRes.error ||
        !Array.isArray(bRes.data)
      ) {
        return { complete: false };
      }

      const baseByProduct = new Map<
        string,
        { effectivePolicy: string | null; availableUnits: number }
      >();
      for (const rawBase of bRes.data) {
        if (!rawBase || typeof rawBase !== 'object') continue;
        const br = rawBase as Record<string, unknown>;
        const pid = typeof br.product_id === 'string' ? br.product_id : '';
        if (!pid) continue;
        baseByProduct.set(pid, {
          effectivePolicy:
            typeof br.effective_policy === 'string'
              ? br.effective_policy
              : null,
          availableUnits: parseFiniteNumber(br.available_units) ?? 0,
        });
      }

      const grouped = new Map<string, Record<string, unknown>[]>();
      for (const rawVar of vRes.data) {
        if (!rawVar || typeof rawVar !== 'object') continue;
        const vr = rawVar as Record<string, unknown>;
        const pid = typeof vr.product_id === 'string' ? vr.product_id : '';
        const vid = typeof vr.id === 'string' ? vr.id : '';
        const prod = pid ? byId.get(pid) : undefined;
        const meta = pid ? loadedRows.get(pid) : undefined;
        if (!prod || !meta || !vid) continue;
        const vPrice =
          parseFiniteNumber(vr.price_override) ?? Number(prod.price ?? 0);
        const vAvail = isProductVariantPurchasable(meta.manageStock, {
          stock_quantity: parseFiniteNumber(vr.stock_quantity) ?? 0,
          effective_policy:
            typeof vr.effective_policy === 'string'
              ? vr.effective_policy
              : null,
          available_units: parseFiniteNumber(vr.available_units) ?? 0,
        });
        const attrs =
          vr.attributes &&
          typeof vr.attributes === 'object' &&
          !Array.isArray(vr.attributes)
            ? (vr.attributes as Record<string, unknown>)
            : null;
        const storage =
          typeof attrs?.storage === 'string' ? attrs.storage.trim() : '';
        const color =
          typeof attrs?.color === 'string' ? attrs.color.trim() : '';
        const sku = typeof vr.sku === 'string' ? vr.sku.trim() : '';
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
        const prod = byId.get(pid);
        const meta = loadedRows.get(pid);
        if (!prod || !meta) continue;
        const vars = grouped.get(pid) ?? [];
        if (vars.length > 0) {
          const anyAvail = vars.some((v) => v.available === true);
          prod.variants = vars;
          prod.has_variants = true;
          prod.requiresVariant = true;
          prod.available = anyAvail;
          prod.inStock = anyAvail;
        } else if (meta.hasVariants) {
          prod.has_variants = true;
          prod.requiresVariant = true;
          prod.available = false;
          prod.inStock = false;
        } else {
          const baseInv = baseByProduct.get(pid);
          const policy = baseInv?.effectivePolicy ?? meta.inventoryPolicy;
          const avail =
            policy === 'serialized_strict'
              ? (baseInv?.availableUnits ?? 0) > 0
              : policy === 'serialized_then_unlimited'
                ? true
                : meta.manageStock === false
                  ? true
                  : meta.stockScalar > 0;
          prod.available = avail;
          prod.inStock = avail;
        }
      }
    }
    return { complete: true };
  } catch {
    return { complete: false };
  }
}
