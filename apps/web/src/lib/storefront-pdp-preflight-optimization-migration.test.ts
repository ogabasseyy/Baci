import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const migrationPath = path.resolve(
  import.meta.dirname,
  '../../../..',
  'supabase/migrations/20261217191000_optimize_storefront_pdp_preflight.sql'
);

describe('storefront PDP preflight optimization migration', () => {
  it('optimizes matched, catalog_nonempty, and lateral category fallback while preserving security and contract', async () => {
    const sql = await readFile(migrationPath, 'utf8');

    expect(sql).toContain(
      'CREATE OR REPLACE FUNCTION private.get_storefront_pdp_preflight'
    );
    expect(sql).toContain(
      'CREATE OR REPLACE FUNCTION public.get_storefront_pdp_preflight'
    );
    expect(sql).toContain('matched AS MATERIALIZED');
    const matchedSection = sql.slice(
      sql.indexOf('matched AS MATERIALIZED'),
      sql.indexOf('membership AS (')
    );
    const matchedBranches = matchedSection.split('UNION ALL');
    expect(matchedBranches).toHaveLength(2);
    expect(matchedBranches[0]).toContain(
      'pg_catalog.lower(p.slug) = input.slug'
    );
    expect(matchedBranches[0]).not.toContain('p.id = input.product_uuid');
    expect(matchedBranches[1]).toContain(
      'input.product_uuid IS NOT NULL\n        AND p.id = input.product_uuid'
    );
    expect(matchedBranches[1]).not.toContain(
      'pg_catalog.lower(p.slug) = input.slug'
    );
    expect(sql).toContain('SELECT EXISTS (SELECT 1 FROM matched) AS present');
    expect(sql).toContain(
      'WHEN NOT EXISTS (SELECT 1 FROM published_merchant) THEN false'
    );
    expect(sql).toContain('FROM matched AS m');
    expect(sql).toContain(
      'WHERE base.category_id IS NULL\n      AND base.product_id IS NOT NULL'
    );
    expect(sql).toContain("SECURITY DEFINER\nSET search_path TO ''");
    expect(sql).toContain(
      'REVOKE ALL ON FUNCTION private.get_storefront_pdp_preflight(text, text)\n  FROM PUBLIC, anon, authenticated, service_role;\nGRANT EXECUTE ON FUNCTION private.get_storefront_pdp_preflight(text, text)\n  TO service_role;'
    );
    expect(sql).toContain(
      'REVOKE ALL ON FUNCTION public.get_storefront_pdp_preflight(text, text)\n  FROM PUBLIC;\nGRANT EXECUTE ON FUNCTION public.get_storefront_pdp_preflight(text, text)\n  TO anon, authenticated, service_role;'
    );
    expect(sql).not.toMatch(/SELECT\s+\*/i);
  });
});
