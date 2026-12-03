import { createClient } from '@supabase/supabase-js';
import { expect, it, vi } from 'vitest';
import { runJumiaWebOrderSync } from './web-order-sync';

vi.mock('@/env', () => ({}));

function setup(fetch: typeof globalThis.fetch) {
  const controller = new AbortController();
  const loadCredential = vi.fn(async () => null);
  const reserveVendorSlot = vi.fn(async () => null);
  const unexpected = vi.fn(async () => {
    throw new Error('Unexpected downstream work');
  });
  const supabase = createClient('https://database.example.test', 'synthetic', {
    auth: { autoRefreshToken: false, persistSession: false },
    global: { fetch },
  });
  return {
    controller,
    loadCredential,
    reserveVendorSlot,
    unexpected,
    run: () =>
      runJumiaWebOrderSync(
        { environment: 'staging', signal: controller.signal },
        {
          supabase,
          loadCredential,
          reserveVendorSlot,
          sendNotification: unexpected,
          sendVendorRead: unexpected,
          sendTokenRefresh: unexpected,
          prepareOAuthRefresh: unexpected,
        }
      ),
  };
}

it('aborts the active-integration database read and leaves the Web job incomplete', async () => {
  const fetch = vi.fn<typeof globalThis.fetch>(async (_input, init) => {
    job.controller.abort();
    init?.signal?.throwIfAborted();
    return Response.json(
      { message: 'Discovery was not cancelled' },
      { status: 400 }
    );
  });
  const job = setup(fetch);

  await expect(job.run()).resolves.toEqual({ failed: true, stockHeld: 0 });

  expect(fetch).toHaveBeenCalledTimes(1);
  const [input, init] = fetch.mock.calls[0] ?? [];
  const url = new URL(String(input));
  expect(url.pathname).toBe('/rest/v1/marketplace_integrations');
  expect(url.searchParams.get('platform')).toBe('eq.jumia');
  expect(url.searchParams.get('is_active')).toBe('eq.true');
  expect(init?.method).toBe('GET');
  expect(init?.signal).toBe(job.controller.signal);
  expect(job.loadCredential).not.toHaveBeenCalled();
  expect(job.reserveVendorSlot).not.toHaveBeenCalled();
  expect(job.unexpected).not.toHaveBeenCalled();
});

it('preserves a real database discovery error on an uncancelled Web job', async () => {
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
  expect(job.loadCredential).not.toHaveBeenCalled();
});
