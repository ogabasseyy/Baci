import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const MIGRATION_DIR = join(
  dirname(fileURLToPath(import.meta.url)),
  '../../../../../supabase/migrations'
);

const INDEX_MIGRATION = join(
  MIGRATION_DIR,
  '20261207065600_brand_authority_pool_index.sql'
);
const HELPERS_MIGRATION = join(
  MIGRATION_DIR,
  '20261207065700_brand_authority_pool_helpers.sql'
);
const RPC_MIGRATION = join(
  MIGRATION_DIR,
  '20261207065800_brand_authority_pool_rpc.sql'
);

describe('brand authority pool index and RPC migrations', () => {
  it('keeps each split migration focused and within the 300-line limit', () => {
    for (const file of [INDEX_MIGRATION, HELPERS_MIGRATION, RPC_MIGRATION]) {
      const lineCount = readFileSync(file, 'utf8').split(/\r?\n/).length;
      expect(lineCount).toBeLessThanOrEqual(300);
    }
  });

  it('starts the index migration with -- disable-transaction and defines the concurrent partial index', () => {
    const sql = readFileSync(INDEX_MIGRATION, 'utf8');
    const firstLine = sql.split(/\r?\n/, 1)[0];
    expect(firstLine).toBe('-- disable-transaction');
    expect(sql).toMatch(
      /CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_products_merchant_brand_norm_active_updated\s+ON public\.products\s*\(\s*merchant_id,\s*pg_catalog\.lower\(pg_catalog\.btrim\(brand\)\),\s*updated_at DESC,\s*id ASC\s*\)\s+WHERE status = 'active'\s+AND \(is_parent IS TRUE OR parent_product_id IS NULL\)/
    );
  });

  it('defines SECURITY INVOKER SQL helpers with search_path = empty and safe grants', () => {
    const sql = readFileSync(HELPERS_MIGRATION, 'utf8');
    expect(sql).toContain(
      'CREATE OR REPLACE FUNCTION public.normalize_brand_authority_slug_v1'
    );
    expect(sql).toContain(
      'CREATE OR REPLACE FUNCTION public.serialize_brand_authority_key_specs_v1'
    );
    expect(sql).toMatch(/SECURITY INVOKER/);
    expect(sql).toMatch(/SET search_path\s*=\s*''/);
    expect(sql).not.toMatch(/SELECT\s+\*/i);
    expect(sql).toMatch(
      /REVOKE ALL ON FUNCTION public\.normalize_brand_authority_slug_v1\(text\)\s+FROM PUBLIC, anon, authenticated, service_role;/
    );
    expect(sql).toMatch(
      /GRANT EXECUTE ON FUNCTION public\.normalize_brand_authority_slug_v1\(text\)\s+TO anon, authenticated;/
    );
    expect(sql).toMatch(
      /REVOKE ALL ON FUNCTION public\.serialize_brand_authority_key_specs_v1\(public\.product_key_specs\)\s+FROM PUBLIC, anon, authenticated, service_role;/
    );
    expect(sql).toMatch(
      /GRANT EXECUTE ON FUNCTION public\.serialize_brand_authority_key_specs_v1\(public\.product_key_specs\)\s+TO anon, authenticated;/
    );
  });

  it('defines SECURITY INVOKER get_storefront_brand_authority_pool_v1 preserving root stock for variant-bearing products', () => {
    const sql = readFileSync(RPC_MIGRATION, 'utf8');
    expect(sql).toContain(
      'CREATE OR REPLACE FUNCTION public.get_storefront_brand_authority_pool_v1'
    );
    expect(sql).toMatch(/SECURITY INVOKER/);
    expect(sql).toMatch(/SET search_path\s*=\s*''/);
    expect(sql).not.toMatch(/SELECT\s+\*\s+FROM\s+public\.products/i);
    expect(sql).not.toMatch(/cost_price/i);
    expect(sql).toMatch(
      /WHEN COALESCE\(mp\.has_variants, false\) IS TRUE\s+THEN 'off'/
    );
    expect(sql).toMatch(
      /REVOKE ALL ON FUNCTION public\.get_storefront_brand_authority_pool_v1\(uuid, text, text\[\], integer\)\s+FROM PUBLIC, anon, authenticated, service_role;/
    );
    expect(sql).toMatch(
      /GRANT EXECUTE ON FUNCTION public\.get_storefront_brand_authority_pool_v1\(uuid, text, text\[\], integer\)\s+TO anon, authenticated;/
    );
  });
});
