import { createClient } from '@supabase/supabase-js';
import { expect, it, vi } from 'vitest';
import { syncJumiaOrderIntegrations } from './order-sync-engine';

vi.mock('@/env', () => ({}));

function setup(fetch: typeof globalThis.fetch) {
  const controller = new AbortController();
  const unexpected = vi.fn(async () => {
    throw new Error('Unexpected downstream work');
  });
  const supabase = createClient('https://database.example.test', 'synthetic', {
    auth: { autoRefreshToken: false, persistSession: false },
    global: { fetch },
  });
  return {
    controller,
    unexpected,
    run: () =>
      syncJumiaOrderIntegrations(supabase, {
        signal: controller.signal,
        createClient: unexpected,
        notifySyncedJumiaOrder: unexpected,
      }),
  };
}

it('preserves the legacy active Jumia query filters and propagates discovery cancellation', async () => {
  const fetch = vi.fn<typeof globalThis.fetch>(async (_input, init) => {
    job.controller.abort();
    init?.signal?.throwIfAborted();
    return Response.json(
      { message: 'Discovery was not cancelled' },
      { status: 400 }
    );
  });
  const job = setup(fetch);

  await expect(job.run()).resolves.toMatchObject({ integrations: [] });

  expect(fetch).toHaveBeenCalledTimes(1);
  const [input, init] = fetch.mock.calls[0] ?? [];
  const url = new URL(String(input));
  expect(url.pathname).toBe('/rest/v1/marketplace_integrations');
  expect(url.searchParams.get('platform')).toBe('eq.jumia');
  expect(url.searchParams.get('is_active')).toBe('eq.true');
  expect(init?.method).toBe('GET');
  expect(init?.signal).toBe(job.controller.signal);
  expect(job.unexpected).not.toHaveBeenCalled();
});

it.each([
  false,
  true,
])('does not load Edge-owned rows or fall back on owner lookup error (%s)', async (failed) => {
  const job = setup(async (input) => {
    const url = new URL(String(input));
    if (url.pathname.endsWith('/marketplace_integrations')) {
      return Response.json([
        { id: 'owned', merchant_id: 'merchant', sync_config: { orders: true } },
      ]);
    }
    expect(url.pathname).toBe('/rest/v1/jumia_legacy_edge_owners');
    expect(url.searchParams.get('integration_id')).toBe('in.(owned)');
    return failed
      ? Response.json({ message: 'blocked' }, { status: 403 })
      : Response.json([{ integration_id: 'owned' }]);
  });
  if (failed)
    await expect(job.run()).rejects.toThrow(
      'Jumia scheduler ownership unavailable'
    );
  else await expect(job.run()).resolves.toMatchObject({ integrations: [] });
  expect(job.unexpected).not.toHaveBeenCalled();
});

it('preserves a database discovery error for the legacy adapter', async () => {
  const fetch = vi.fn<typeof globalThis.fetch>(async () =>
    Response.json(
      { code: '42501', message: 'Scope unavailable' },
      { status: 403 }
    )
  );
  const job = setup(fetch);

  await expect(job.run()).rejects.toThrow(
    'Failed to load Jumia integrations: Scope unavailable'
  );
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(job.unexpected).not.toHaveBeenCalled();
});
