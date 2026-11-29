const REST_PATH = '/rest/v1/';
const SINGLE_ROW_ACCEPT = 'application/vnd.pgrst.object+json';

// These lookups treat "no rows" as a broken read, so each needs an explicit
// "not found" answer. A new lookup with that rule must be added here, or the
// CI prerender pass fails on the pages that call it.
const LOOKUP_PATHS = new Set(
  [
    'resolve_storefront_public_snapshot_v2',
    'get_storefront_pdp_core_v2',
    'get_storefront_pdp_semantic_enrichment_v1',
  ].map((rpc) => `${REST_PATH}rpc/${rpc}`)
);

function answer(input: RequestInfo | URL, init?: RequestInit): Response {
  const { pathname } = new URL(input instanceof Request ? input.url : input);

  if (!pathname.startsWith(REST_PATH)) {
    return Response.json({ message: 'No such service' }, { status: 503 });
  }
  if (LOOKUP_PATHS.has(pathname)) {
    return Response.json([{ resolution_status: 'not_found' }]);
  }
  if (new Headers(init?.headers).get('accept') === SINGLE_ROW_ACCEPT) {
    return Response.json(
      { code: 'PGRST116', message: 'The result contains 0 rows' },
      { status: 406 }
    );
  }
  return Response.json([]);
}

/**
 * A database with nothing in it, for the CI prerender pass
 * (`BACI_STOREFRONT_BUILD_READS=empty`). Storefront pages must be able to
 * render, because Next.js fails a page whenever a cached read errors, even one
 * the app catches. Deploy builds and the running app never use this.
 */
export function createEmptyDatabaseStorefrontFetch() {
  return (async (input: RequestInfo | URL, init?: RequestInit) =>
    answer(input, init)) satisfies typeof fetch;
}
