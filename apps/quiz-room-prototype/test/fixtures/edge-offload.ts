import { vi } from 'vitest';
import type { EdgeOffloadRouteDeps } from '../../src/edge-offload-routes';
export const MERCHANT_ID = '22222222-2222-4222-8222-222222222222';
export const EVENT_ID = '33333333-3333-4333-8333-333333333333';

export function createDeps(overrides: Partial<EdgeOffloadRouteDeps> = {}) {
  const coordFetches = new Map<string, ReturnType<typeof vi.fn>>();
  const shardFetches = new Map<string, ReturnType<typeof vi.fn>>();

  const deps: EdgeOffloadRouteDeps = {
    coordinatorSecret: 'coord-secret',
    supabaseUrl: 'https://demo.supabase.co',
    ticketSecret: 'ticket-secret-123456',
    getCoordinatorStub(name) {
      let fn = coordFetches.get(name);
      if (!fn) {
        fn = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) =>
          Response.json({
            ok: true,
            applied: true,
            mirrored: true,
            snapshot: init?.body ? JSON.parse(String(init.body)) : undefined,
          })
        );
        coordFetches.set(name, fn);
      }
      return { fetch: fn as unknown as typeof fetch };
    },
    getResultShardStub(name) {
      let fn = shardFetches.get(name);
      if (!fn) {
        fn = vi.fn(
          async () =>
            new Response(
              JSON.stringify({ materialized: false, nextOffset: 0 }),
              {
                status: 200,
              }
            )
        );
        shardFetches.set(name, fn);
      }
      return { fetch: fn as unknown as typeof fetch };
    },
    async readJsonBody<T>(req: Request) {
      return (await req.json()) as T;
    },
    jsonResponse(data, status = 200, headers = {}) {
      return new Response(JSON.stringify(data), {
        status,
        headers: { 'Content-Type': 'application/json', ...headers },
      });
    },
    ...overrides,
  };

  return { deps, coordFetches, shardFetches };
}
