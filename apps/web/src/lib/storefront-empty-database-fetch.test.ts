import { PostgrestClient } from '@supabase/postgrest-js';
import type { SupabaseClient } from '@supabase/supabase-js';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { StorefrontDatabase } from '@/types/storefront-database';
import { readStorefrontMerchantSnapshot } from './storefront-merchant-snapshot';
import { createPriorityStorefrontReadFetch } from './storefront-priority-read-fetch';
import { createStorefrontPublicReadFetch } from './storefront-public-read-fetch';

const REST_URL = 'https://placeholder.supabase.co/rest/v1';
const FACTORIES = [
  ['public reads', createStorefrontPublicReadFetch],
  ['priority reads', createPriorityStorefrontReadFetch],
] as const;

function forbidNetwork() {
  return vi
    .spyOn(globalThis, 'fetch')
    .mockRejectedValue(new Error('network access must remain disabled'));
}

describe('BACI_STOREFRONT_BUILD_READS=empty', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  // Static storefront pages fail to prerender when any cached read errors, so
  // the CI prerender pass needs successful empty answers, not "unavailable".
  describe.each(FACTORIES)('%s', (_name, createFetch) => {
    it('answers table reads with no rows and never touches the network', async () => {
      vi.stubEnv('BACI_STOREFRONT_BUILD_READS', 'empty');
      const network = forbidNetwork();
      const client = new PostgrestClient(REST_URL, { fetch: createFetch() });

      const { data, error } = await client.from('categories').select('name');

      expect({ data, error }).toEqual({ data: [], error: null });
      expect(network).not.toHaveBeenCalled();
    });
  });

  it('tells the store lookup there is no such store', async () => {
    vi.stubEnv('BACI_STOREFRONT_BUILD_READS', 'empty');
    forbidNetwork();
    const client = new PostgrestClient(REST_URL, {
      fetch: createStorefrontPublicReadFetch(),
    }) as unknown as SupabaseClient<StorefrontDatabase>;

    await expect(
      readStorefrontMerchantSnapshot(client, 'ogabassey.com')
    ).resolves.toEqual({ status: 'not_found' });
  });

  // The pinned priority product is prerendered even when the database is empty.
  it.each([
    'get_storefront_pdp_core_v2',
    'get_storefront_pdp_semantic_enrichment_v1',
  ])('answers the %s lookup with "not found", not "no rows"', async (rpc) => {
    vi.stubEnv('BACI_STOREFRONT_BUILD_READS', 'empty');
    forbidNetwork();

    const response = await createStorefrontPublicReadFetch()(
      `${REST_URL}/rpc/${rpc}`,
      { method: 'POST' }
    );

    expect(await response.json()).toEqual([
      expect.objectContaining({ resolution_status: 'not_found' }),
    ]);
  });

  it('rejects a single-row read the way an empty table does', async () => {
    vi.stubEnv('BACI_STOREFRONT_BUILD_READS', 'empty');
    const client = new PostgrestClient(REST_URL, {
      fetch: createStorefrontPublicReadFetch(),
    });

    const { data, error } = await client
      .from('merchants')
      .select('id')
      .single();

    expect(data).toBeNull();
    expect(error?.code).toBe('PGRST116');
  });

  it('does not pretend to be anything but the database', async () => {
    vi.stubEnv('BACI_STOREFRONT_BUILD_READS', 'empty');
    const network = forbidNetwork();

    const response = await createStorefrontPublicReadFetch()(
      'https://placeholder.supabase.co/storage/v1/object/public/logo.png'
    );

    expect(response.status).toBe(503);
    expect(network).not.toHaveBeenCalled();
  });

  it('reads the address and Accept header of a Request input', async () => {
    vi.stubEnv('BACI_STOREFRONT_BUILD_READS', 'empty');
    forbidNetwork();
    const request = new Request(`${REST_URL}/merchants?select=id`, {
      headers: { accept: 'application/vnd.pgrst.object+json' },
    });

    const response = await createStorefrontPublicReadFetch()(request);

    expect(response.status).toBe(406);
  });

  // postgrest-js appends this parameter for `.stripNulls().single()`.
  it('still sees a single-row read that also asks to strip nulls', async () => {
    vi.stubEnv('BACI_STOREFRONT_BUILD_READS', 'empty');
    forbidNetwork();

    const response = await createStorefrontPublicReadFetch()(
      `${REST_URL}/merchants?select=id`,
      {
        headers: {
          accept: 'application/vnd.pgrst.object+json;nulls=stripped',
        },
      }
    );

    expect(response.status).toBe(406);
  });

  it('does not pretend a table write worked', async () => {
    vi.stubEnv('BACI_STOREFRONT_BUILD_READS', 'empty');
    const client = new PostgrestClient(REST_URL, {
      fetch: createStorefrontPublicReadFetch(),
    });

    const { error, status } = await client
      .from('categories')
      .insert({ name: 'Phones' });

    expect(status).toBe(503);
    expect(error).not.toBeNull();
  });

  it('answers a single-row lookup with one object, not a list', async () => {
    vi.stubEnv('BACI_STOREFRONT_BUILD_READS', 'empty');

    const response = await createStorefrontPublicReadFetch()(
      `${REST_URL}/rpc/get_storefront_pdp_core_v2`,
      {
        method: 'POST',
        headers: { accept: 'application/vnd.pgrst.object+json' },
      }
    );

    expect(await response.json()).toEqual({ resolution_status: 'not_found' });
  });

  it('fails an already aborted read, as the real fetch does', async () => {
    vi.stubEnv('BACI_STOREFRONT_BUILD_READS', 'empty');
    const read = createStorefrontPublicReadFetch();
    const signal = AbortSignal.abort();

    await expect(read(`${REST_URL}/categories`, { signal })).rejects.toBe(
      signal.reason
    );
    await expect(
      read(new Request(`${REST_URL}/categories`, { signal }))
    ).rejects.toMatchObject({ name: 'AbortError' });
  });

  // Node's fetch refuses a relative address, so the stand-in must too: taking
  // one would pass this CI step for a page that fails in production.
  it('rejects a relative address, as the real fetch does', async () => {
    vi.stubEnv('BACI_STOREFRONT_BUILD_READS', 'empty');

    await expect(
      createStorefrontPublicReadFetch()('/rest/v1/categories')
    ).rejects.toThrow(TypeError);
  });

  describe.each(FACTORIES)('%s outside the CI pass', (_name, createFetch) => {
    it.each([
      'bounded',
      '',
    ])('still reads the real database when build reads are %j', async (mode) => {
      vi.stubEnv('BACI_STOREFRONT_BUILD_READS', mode);
      const network = vi
        .spyOn(globalThis, 'fetch')
        .mockResolvedValue(Response.json([{ name: 'Phones' }]));

      await createFetch()(`${REST_URL}/categories?select=name`);

      expect(network).toHaveBeenCalledTimes(1);
    });
  });
});
