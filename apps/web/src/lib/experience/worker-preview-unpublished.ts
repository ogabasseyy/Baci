interface OwnerProductQueryBuilder {
  select: (cols: string) => OwnerProductQueryBuilder;
  eq: (col: string, val: unknown) => OwnerProductQueryBuilder;
  order?: (
    col: string,
    opts?: { ascending?: boolean }
  ) => OwnerProductQueryBuilder;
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
      ? (supabase as { from: (t: string) => OwnerProductQueryBuilder })
      : null;
  if (!db) return { complete: false };
  try {
    const pageSize = 100;
    for (let page = 0; page < 6; page++) {
      if (Date.now() >= deadlineAt) return { complete: false };
      const base = db
        .from('products')
        .select(
          'id, name, slug, sku, brand, condition, description, price, stock_quantity, manage_stock, category_id'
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
        byId.set(id, {
          ...prev,
          id,
          slug: typeof r.slug === 'string' ? r.slug : prev.slug,
          name: typeof r.name === 'string' ? r.name : prev.name,
          price,
          priceNgn: price,
          available: avail,
          inStock: avail,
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
          variants: Array.isArray(prev.variants) ? prev.variants : [],
        });
      }
      if (byId.size >= 512) return { complete: false };
      if (res.data.length < pageSize || typeof ordered.range !== 'function') {
        return { complete: true };
      }
    }
    return { complete: false };
  } catch {
    return { complete: false };
  }
}
