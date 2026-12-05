import { createClient } from '@supabase/supabase-js';
import { describe, expect, it, vi } from 'vitest';
import { brandAuthorityTaxonomy } from './brand-authority-taxonomy';
import { readBrandAuthorityPage } from './read-brand-authority-page';

const apple = brandAuthorityTaxonomy.getEntry('smartphones', 'apple');
if (!apple) throw new Error('Missing Apple taxonomy');
const options = {
  merchantId: 'merchant-1',
  categorySlug: 'smartphones',
  entry: apple,
  from: 0,
  size: 301,
  select: 'id,name,product_key_specs(chipset)',
  projected: true,
  joinCategory: true,
};
const items = [
  { id: 'phone', name: 'iPhone', product_key_specs: { chipset: 'A15' } },
];
const category = {
  id: 'cat',
  name: 'Phones',
  is_active: true,
  shop: { items },
};

function fixture(data: unknown, status = 200) {
  const urls: URL[] = [];
  const client = createClient('https://example.test', 'anonymous', {
    auth: { persistSession: false, autoRefreshToken: false },
    global: {
      fetch: vi.fn(async (input) => {
        urls.push(new URL(String(input)));
        return Response.json(data, { status });
      }),
    },
  });
  return {
    urls,
    read: (params = options) => readBrandAuthorityPage(client, params),
  };
}

describe('PDP brand inventory transport', () => {
  it('checks the category and reads the complete merchant pool in one bounded public request', async () => {
    const { read, urls } = fixture([category]);
    expect(await read()).toEqual(items);
    expect(urls).toHaveLength(1);
    expect(urls[0].pathname).toBe('/rest/v1/categories');
    const query = urls[0].searchParams;
    expect(query.get('select')).toContain(
      'shop:merchants!categories_merchant_id_fkey'
    );
    expect(query.get('select')).toContain(
      'items:products!products_merchant_id_fkey(id,name,product_key_specs(chipset))'
    );
    expect(Object.fromEntries(query)).toMatchObject({
      merchant_id: 'eq.merchant-1',
      slug: 'eq.smartphones',
      is_active: 'not.is.false',
      'shop.items.merchant_id': 'eq.merchant-1',
      'shop.items.status': 'eq.active',
      'shop.items.inventory_anchor.merchant_id': 'eq.merchant-1',
      'shop.items.inventory_anchor.is_inventory_anchor': 'eq.true',
      'shop.items.order': 'updated_at.desc,id.asc',
      'shop.items.limit': '301',
      'shop.items.or':
        '(and(is_parent.eq.true,brand.ilike.Apple),and(parent_product_id.is.null,brand.ilike.Apple),and(is_parent.eq.true,brand.ilike.iPhone),and(parent_product_id.is.null,brand.ilike.iPhone))',
    });
  });
  it('keeps the single-brand filter scoped to products and allows a complete empty pool', async () => {
    const { read, urls } = fixture([
      { ...category, is_active: null, shop: { items: [] } },
    ]);
    expect(
      await read({ ...options, entry: { ...options.entry, brandAliases: [] } })
    ).toEqual([]);
    expect(urls[0].searchParams.get('shop.items.brand')).toBe('ilike.Apple');
    expect(urls[0].searchParams.get('shop.items.or')).toBe(
      '(is_parent.eq.true,parent_product_id.is.null)'
    );
  });
  it.each([
    [],
    [{ ...category, is_active: false }],
  ])('rejects unavailable categories without another read (%#)', async (...rows) => {
    const { read, urls } = fixture(rows);
    expect(await read()).toBeNull();
    expect(urls).toHaveLength(1);
  });
  it('does not cache a malformed or inaccessible merchant pool as empty', async () => {
    await expect(
      fixture([{ ...category, shop: null }]).read()
    ).rejects.toThrow();
    await expect(
      fixture([{ ...category, name: null }]).read()
    ).rejects.toThrow();
    await expect(fixture([category, category]).read()).rejects.toBeDefined();
    await expect(
      fixture({ message: 'unavailable' }, 403).read()
    ).rejects.toBeDefined();
  });
});
