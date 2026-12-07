import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const MIGRATION_PATH = join(
  dirname(fileURLToPath(import.meta.url)),
  '../../../../../supabase/migrations/20261207065600_brand_authority_pool_index_and_rpc.sql'
);

describe('brand authority pool index and RPC migration', () => {
  it('starts with -- disable-transaction and defines the concurrent brand-keyed partial index', () => {
    const sql = readFileSync(MIGRATION_PATH, 'utf8');
    const firstLine = sql.split(/\r?\n/, 1)[0];
    expect(firstLine).toBe('-- disable-transaction');
    expect(sql).toMatch(
      /CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_products_merchant_brand_norm_active_updated\s+ON public\.products\s*\(\s*merchant_id,\s*pg_catalog\.lower\(pg_catalog\.btrim\(brand\)\),\s*updated_at DESC,\s*id ASC\s*\)\s+WHERE status = 'active'\s+AND \(is_parent IS TRUE OR parent_product_id IS NULL\)/
    );
  });

  it('defines SECURITY INVOKER get_storefront_brand_authority_pool_v1 with explicit columns and safe grants', () => {
    const sql = readFileSync(MIGRATION_PATH, 'utf8');
    expect(sql).toContain(
      'CREATE OR REPLACE FUNCTION public.get_storefront_brand_authority_pool_v1'
    );
    expect(sql).toMatch(/SECURITY INVOKER/);
    expect(sql).toMatch(/SET search_path\s*=\s*''/);
    expect(sql).not.toMatch(/SELECT\s+\*\s+FROM\s+public\.products/i);
    expect(sql).not.toMatch(/cost_price/i);
    expect(sql).toMatch(
      /REVOKE ALL ON FUNCTION public\.get_storefront_brand_authority_pool_v1\(uuid, text, text\[\], integer\)\s+FROM PUBLIC, anon, authenticated, service_role;/
    );
    expect(sql).toMatch(
      /GRANT EXECUTE ON FUNCTION public\.get_storefront_brand_authority_pool_v1\(uuid, text, text\[\], integer\)\s+TO anon, authenticated;/
    );
  });
});
