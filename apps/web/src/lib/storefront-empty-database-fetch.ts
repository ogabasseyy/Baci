import type { StorefrontDatabase } from '@/types/storefront-database';

const REST_PATH = '/rest/v1/';
const SINGLE_ROW_ACCEPT = 'application/vnd.pgrst.object+json';

type Functions = StorefrontDatabase['public']['Functions'];
type ResolutionLookup = {
  [Name in keyof Functions]: Functions[Name]['Returns'] extends readonly {
    resolution_status: string;
  }[]
    ? Name
    : never;
}[keyof Functions];

// These lookups treat "no rows" as a broken read, so each needs an explicit
// "not found" answer. Typecheck fails here when a function returning
// `resolution_status` is missing. A lookup that says "not found" some other
// way needs its own answer below, or the CI prerender pass fails on its pages.
const LOOKUPS = {
  resolve_storefront_public_snapshot_v2: true,
  get_storefront_pdp_core_v2: true,
  get_storefront_pdp_semantic_enrichment_v1: true,
} satisfies Record<ResolutionLookup, true>;
const LOOKUP_PATHS = new Set(
  Object.keys(LOOKUPS).map((rpc) => `${REST_PATH}rpc/${rpc}`)
);

function answer(input: RequestInfo | URL, init?: RequestInit): Response {
  // As with the real fetch, `init` replaces what a Request input carries.
  const request = input instanceof Request ? input : undefined;
  (init?.signal ?? request?.signal)?.throwIfAborted();
  const { pathname } = new URL(input instanceof Request ? input.url : input);

  // Only tables and functions are stood in for. A page that starts needing
  // storage or auth to prerender fails here, not on a made-up answer.
  if (!pathname.startsWith(REST_PATH)) {
    return Response.json({ message: 'No such service' }, { status: 503 });
  }
  if (LOOKUP_PATHS.has(pathname)) {
    return Response.json([{ resolution_status: 'not_found' }]);
  }
  const headers = new Headers(init?.headers ?? request?.headers);
  if (headers.get('accept')?.includes(SINGLE_ROW_ACCEPT)) {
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
