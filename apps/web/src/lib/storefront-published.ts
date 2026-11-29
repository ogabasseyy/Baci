/**
 * Shared guard for leaf storefront server routes when the tenant is explicitly
 * unpublished outside local development.
 *
 * Uses strict `=== false` rather than falsy checks so synthetic unit-test
 * merchant fixtures that omit `is_published` keep rendering while real
 * Supabase merchant snapshots (`is_published: boolean`) never stream draft
 * catalog, blog, or content HTML in SSR responses.
 */
export function isStorefrontUnpublished(
  merchant: { is_published?: boolean | null } | null | undefined
): boolean {
  return (
    merchant?.is_published === false && process.env.NODE_ENV !== 'development'
  );
}
