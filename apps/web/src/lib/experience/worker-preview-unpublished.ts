interface OwnerTableBuilder {
  select: (cols: string) => OwnerTableBuilder;
  eq: (col: string, val: unknown) => OwnerTableBuilder;
  in?: (col: string, vals: readonly string[]) => OwnerTableBuilder;
  order?: (col: string, opts?: { ascending?: boolean }) => OwnerTableBuilder;
  range?: (
    from: number,
    to: number
  ) => PromiseLike<{ data: unknown; error: unknown }>;
  limit: (n: number) => PromiseLike<{ data: unknown; error: unknown }>;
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
    typeof (supabase as { from?: unknown }).from === 'function'
      ? (supabase as { from: (t: string) => OwnerTableBuilder })
      : null;
  if (!db) return { complete: false };
  try {
    const pageSize = 100;
    const needVariantIds: string[] = [];
    let catalogComplete = false;
    for (let page = 0; page < 6; page++) {
      if (Date.now() >= deadlineAt) return { complete: false };
      const base = db
        .from('products')
        .select(
          'id, name, slug, sku, brand, condition, description, price, stock_quantity, manage_stock, has_variants, category_id'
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
        const id = typeof r.id === 'string' ? r.id : '';
        if (!id || byId.size >= 512) continue;
        const prev = byId.get(id) ?? {};
        const price =
          typeof r.price === 'number' ? r.price : Number(prev.price ?? 0);
        const avail =
          r.manage_stock === true ? Number(r.stock_quantity ?? 0) > 0 : true;
        const hasVars = r.has_variants === true;
        const prevVars = Array.isArray(prev.variants) ? prev.variants : [];
        if (hasVars && prevVars.length === 0) needVariantIds.push(id);
        byId.set(id, {
          ...prev,
          id,
          slug: typeof r.slug === 'string' ? r.slug : prev.slug,
          name: typeof r.name === 'string' ? r.name : prev.name,
          price,
          priceNgn: price,
          available: avail,
          inStock: avail,
          ...(hasVars ? { has_variants: true, requiresVariant: true } : {}),
          ...(typeof r.sku === 'string' && r.sku ? { sku: r.sku } : {}),
          ...(typeof r.brand === 'string' && r.brand ? { brand: r.brand } : {}),
          ...(typeof r.condition === 'string' && r.condition
            ? { condition: r.condition }
            : {}),
          ...(typeof r.description === 'string' && r.description
            ? { description: r.description }
            : {}),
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
    if (needVariantIds.length === 0) return { complete: true };

    for (let offset = 0; offset < needVariantIds.length; offset += 100) {
      if (Date.now() >= deadlineAt) return { complete: false };
      const batch = needVariantIds.slice(offset, offset + 100);
      const grouped = new Map<string, Record<string, unknown>[]>();
      const vPageSize = 500;
      let vBatchComplete = false;
      for (let vPage = 0; vPage < 20; vPage++) {
        if (Date.now() >= deadlineAt) return { complete: false };
        const vBase = db
          .from('product_variants')
          .select('id, product_id, name, sku, price_override, stock_quantity')
          .eq('merchant_id', merchantId);
        if (typeof vBase.in !== 'function') return { complete: false };
        const vFiltered = vBase.in('product_id', batch);
        const vOrdered =
          typeof vFiltered.order === 'function'
            ? vFiltered.order('id', { ascending: true })
            : vFiltered;
        const vRes =
          typeof vOrdered.range === 'function'
            ? await vOrdered.range(
                vPage * vPageSize,
                (vPage + 1) * vPageSize - 1
              )
            : await vOrdered.limit(vPageSize);
        if (!vRes || vRes.error || !Array.isArray(vRes.data)) {
          return { complete: false };
        }
        for (const rawVar of vRes.data) {
          if (!rawVar || typeof rawVar !== 'object') continue;
          const vr = rawVar as Record<string, unknown>;
          const pid = typeof vr.product_id === 'string' ? vr.product_id : '';
          const vid = typeof vr.id === 'string' ? vr.id : '';
          const prod = pid ? byId.get(pid) : undefined;
          if (!prod || !vid) continue;
          const vPrice =
            typeof vr.price_override === 'number'
              ? vr.price_override
              : Number(prod.price ?? 0);
          const vAvail = Number(vr.stock_quantity ?? 0) > 0;
          const list = grouped.get(pid) ?? [];
          list.push({
            id: vid,
            label: typeof vr.name === 'string' && vr.name ? vr.name : vid,
            price: vPrice,
            priceNgn: vPrice,
            available: vAvail,
            inStock: vAvail,
            ...(typeof vr.sku === 'string' && vr.sku ? { sku: vr.sku } : {}),
          });
          grouped.set(pid, list);
        }
        if (vRes.data.length < vPageSize) {
          vBatchComplete = typeof vOrdered.range === 'function' || vPage === 0;
          break;
        }
        if (typeof vOrdered.range !== 'function') return { complete: false };
      }
      if (!vBatchComplete) return { complete: false };
      for (const pid of batch) {
        const prod = byId.get(pid);
        const vars = grouped.get(pid) ?? [];
        if (prod && vars.length > 0) prod.variants = vars;
        else if (prod?.has_variants === true) return { complete: false };
      }
    }
    return { complete: true };
  } catch {
    return { complete: false };
  }
}
