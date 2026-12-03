import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('next/cache', () => ({
  revalidateTag: vi.fn(),
}));

import type {
  DomainBindingRow,
  DomainLifecycleWriter,
} from './domain-lifecycle-writer';
import {
  reconcileDeletingBinding,
  reconcileProvisioningBinding,
} from './domain-saas-orchestrator';

function makeBinding(
  overrides: Partial<DomainBindingRow> = {}
): DomainBindingRow {
  return {
    id: 'binding-1',
    domain_id: 'domain-1',
    merchant_id: 'merchant-1',
    hostname: 'shop.example.com',
    dns_routing_provider: 'cloudflare_saas',
    cloudflare_zone_id: 'zone_1',
    cloudflare_hostname_id: null,
    requested_is_primary: false,
    lifecycle_state: 'provisioning',
    current_operation_id: 'op-1',
    in_flight_lease_until: '2026-11-28T13:00:00Z',
    cloudflare_create_state: 'none',
    vercel_create_state: 'none',
    next_reconcile_at: '2026-11-28T13:00:00Z',
    provider_verification_records: [],
    ...overrides,
  };
}

function makeWriter(initial: DomainBindingRow): DomainLifecycleWriter {
  let current = { ...initial };
  return {
    claimDueBindings: vi.fn(async () => [current]),
    recordProviderResult: vi.fn(async (input) => {
      current = {
        ...current,
        cloudflare_zone_id:
          input.cloudflareZoneId ?? current.cloudflare_zone_id,
        cloudflare_hostname_id:
          input.cloudflareHostnameId ?? current.cloudflare_hostname_id,
        cloudflare_create_state:
          input.provider === 'cloudflare'
            ? ((input.state === 'failed'
                ? 'none'
                : input.state) as DomainBindingRow['cloudflare_create_state'])
            : current.cloudflare_create_state,
        vercel_create_state:
          input.provider === 'vercel'
            ? ((input.state === 'failed'
                ? 'none'
                : input.state) as DomainBindingRow['vercel_create_state'])
            : current.vercel_create_state,
        provider_verification_records:
          input.verificationRecords ?? current.provider_verification_records,
      };
      if (
        current.lifecycle_state === 'provisioning' &&
        current.cloudflare_create_state === 'confirmed' &&
        current.vercel_create_state === 'confirmed'
      ) {
        current = { ...current, lifecycle_state: 'pending_verification' };
      }
      return current;
    }),
    advanceToVerifyingRouting: vi.fn(async () => current),
    commitDomainActive: vi.fn(async () => current),
    withdrawVerifyingRouting: vi.fn(async () => current),
    finalizeDomainDeletion: vi.fn(async () => {
      const cfDone =
        current.cloudflare_create_state === 'deleted' ||
        current.cloudflare_create_state === 'none';
      const vercelDone =
        current.vercel_create_state === 'deleted' ||
        current.vercel_create_state === 'none';
      return cfDone && vercelDone;
    }),
    listActiveSaasPurgeTargets: vi.fn(async () => []),
  };
}

describe('domain-saas-orchestrator', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('recovers an unresolved Cloudflare attempt after crash without issuing a second create', async () => {
    // Process crashed right after dispatching CF create (state = in_flight, no hostname_id)
    const initial = makeBinding({
      cloudflare_create_state: 'in_flight',
      vercel_create_state: 'none',
    });
    const writer = makeWriter(initial);

    const fetchImpl = vi.fn(
      async (_url: string | URL | Request, init?: RequestInit) => {
        // Must ONLY do GET lookup, never POST create while resuming unresolved attempt
        expect(init?.method).toBe('GET');
        return new Response(
          JSON.stringify({
            success: true,
            result: [
              {
                id: 'cf_recovered_1',
                hostname: 'shop.example.com',
                status: 'pending',
                ssl: { status: 'pending_validation', validation_records: [] },
              },
            ],
          }),
          { status: 200 }
        );
      }
    );

    const vercelClient = {
      addDomain: vi.fn(async () => ({
        name: 'shop.example.com',
        apexName: 'example.com',
        projectId: 'prj_1',
        updatedAt: 1,
        createdAt: 1,
        verified: false,
        verification: [],
      })),
      removeDomain: vi.fn(),
      verifyDomain: vi.fn(),
    };

    const res = await reconcileProvisioningBinding(initial, {
      cfConfig: { apiToken: 'tok', zoneId: 'zone_1', fetchImpl },
      writer,
      vercelClient,
    });

    expect(res.settled).toBe(true);
    expect(res.binding.cloudflare_hostname_id).toBe('cf_recovered_1');
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(vercelClient.addDomain).toHaveBeenCalledTimes(1);
  });

  it('does not mark Cloudflare create indeterminate when the initial read-only GET lookup times out', async () => {
    const initial = makeBinding({
      lifecycle_state: 'provisioning',
      cloudflare_create_state: 'none',
      vercel_create_state: 'confirmed',
    });
    const writer = makeWriter(initial);

    // Sweep 1: initial read-only GET lookup times out before any POST is issued
    const timeoutFetch = vi.fn(async () => {
      throw new Error('network timeout during lookup');
    });
    const sweep1 = await reconcileProvisioningBinding(initial, {
      cfConfig: { apiToken: 'tok', zoneId: 'zone_1', fetchImpl: timeoutFetch },
      writer,
    });
    expect(sweep1.settled).toBe(false);
    expect(sweep1.binding.cloudflare_create_state).toBe('none');
    expect(writer.recordProviderResult).not.toHaveBeenCalledWith(
      expect.objectContaining({ provider: 'cloudflare', state: 'in_flight' })
    );

    // Sweep 2: GET returns empty list -> records in_flight, then issues POST create and settles
    const createFetch = vi.fn(
      async (_input: string | URL | Request, init?: RequestInit) => {
        if (init?.method === 'POST') {
          return new Response(
            JSON.stringify({
              success: true,
              result: {
                id: 'cf_created_1',
                hostname: 'shop.example.com',
                status: 'pending',
                ssl: { status: 'pending_validation', validation_records: [] },
              },
            }),
            { status: 201 }
          );
        }
        return new Response(JSON.stringify({ success: true, result: [] }), {
          status: 200,
        });
      }
    );
    const sweep2 = await reconcileProvisioningBinding(sweep1.binding, {
      cfConfig: { apiToken: 'tok', zoneId: 'zone_1', fetchImpl: createFetch },
      writer,
    });
    expect(sweep2.settled).toBe(true);
    expect(sweep2.binding.cloudflare_hostname_id).toBe('cf_created_1');
  });

  it('allows a fresh Cloudflare create rejected with HTTP 429 to retry on the next sweep', async () => {
    const initial = makeBinding({
      lifecycle_state: 'provisioning',
      cloudflare_create_state: 'none',
      vercel_create_state: 'confirmed',
    });
    const writer = makeWriter(initial);

    const rateLimitedFetch = vi.fn(
      async (_input: string | URL | Request, init?: RequestInit) => {
        if (init?.method === 'POST') {
          return new Response('', { status: 429 });
        }
        return new Response(JSON.stringify({ success: true, result: [] }), {
          status: 200,
        });
      }
    );

    const sweep1 = await reconcileProvisioningBinding(initial, {
      cfConfig: {
        apiToken: 'tok',
        zoneId: 'zone_1',
        fetchImpl: rateLimitedFetch,
      },
      writer,
    });
    expect(sweep1.settled).toBe(false);
    expect(sweep1.binding.cloudflare_create_state).toBe('none');
    expect(writer.recordProviderResult).toHaveBeenLastCalledWith(
      expect.objectContaining({
        provider: 'cloudflare',
        state: 'failed',
        nextReconcileSeconds: 120,
      })
    );
  });

  it('keeps hostname reserved when unresolved Cloudflare create has not appeared yet, then deletes on late appearance after 120s', async () => {
    // Vercel already settled as deleted; Cloudflare create timed out (indeterminate)
    const initial = makeBinding({
      lifecycle_state: 'deleting_reconciling',
      cloudflare_create_state: 'indeterminate',
      vercel_create_state: 'deleted',
    });
    const writer = makeWriter(initial);

    // Sweep 1 (t=120s): Cloudflare still returns empty list -> MUST NOT release
    const emptyFetch = vi.fn(
      async () =>
        new Response(JSON.stringify({ success: true, result: [] }), {
          status: 200,
        })
    );
    const sweep1 = await reconcileDeletingBinding(initial, {
      cfConfig: { apiToken: 'tok', zoneId: 'zone_1', fetchImpl: emptyFetch },
      writer,
    });
    expect(sweep1.released).toBe(false);
    expect(sweep1.binding.cloudflare_create_state).toBe('indeterminate');

    // Sweep 2 (t=150s): Late Cloudflare object appears -> ID persisted, deleted, and hostname released
    const lateAppearFetch = vi.fn(
      async (input: string | URL | Request, init?: RequestInit) => {
        const url = String(input);
        if (init?.method === 'DELETE') {
          return new Response(
            JSON.stringify({ success: true, result: { id: 'cf_late_99' } }),
            { status: 200 }
          );
        }
        if (url.includes('/custom_hostnames/cf_late_99')) {
          return new Response(
            JSON.stringify({
              success: true,
              result: {
                id: 'cf_late_99',
                hostname: 'shop.example.com',
                status: 'pending',
              },
            }),
            { status: 200 }
          );
        }
        return new Response(
          JSON.stringify({
            success: true,
            result: [
              {
                id: 'cf_late_99',
                hostname: 'shop.example.com',
                status: 'pending',
              },
            ],
          }),
          { status: 200 }
        );
      }
    );

    const sweep2 = await reconcileDeletingBinding(sweep1.binding, {
      cfConfig: {
        apiToken: 'tok',
        zoneId: 'zone_1',
        fetchImpl: lateAppearFetch,
      },
      writer,
    });
    expect(sweep2.released).toBe(true);
    expect(sweep2.binding.cloudflare_hostname_id).toBe('cf_late_99');
    expect(sweep2.binding.cloudflare_create_state).toBe('deleted');
    expect(lateAppearFetch).toHaveBeenCalledTimes(3);
  });

  it('persists a late-discovered Cloudflare ID before DELETE so a lost DELETE response still completes on the next sweep', async () => {
    const initial = makeBinding({
      lifecycle_state: 'deleting_reconciling',
      cloudflare_hostname_id: null,
      cloudflare_create_state: 'indeterminate',
      vercel_create_state: 'deleted',
    });
    const writer = makeWriter(initial);
    const events: string[] = [];
    const origRecord = writer.recordProviderResult;
    writer.recordProviderResult = vi.fn(async (input) => {
      events.push(
        `record:${input.state}:${input.cloudflareHostnameId ?? 'none'}`
      );
      return origRecord(input);
    });

    // Sweep 1: discovers cf_recovered_1, persists it, then DELETE times out (lost response)
    const lostDeleteFetch = vi.fn(
      async (input: string | URL | Request, init?: RequestInit) => {
        const url = String(input);
        if (init?.method === 'DELETE') {
          events.push('cf:DELETE');
          throw new Error('network timeout after Cloudflare deleted');
        }
        if (url.includes('/custom_hostnames/cf_recovered_1')) {
          return new Response(
            JSON.stringify({
              success: true,
              result: {
                id: 'cf_recovered_1',
                hostname: 'shop.example.com',
                status: 'pending',
              },
            }),
            { status: 200 }
          );
        }
        return new Response(
          JSON.stringify({
            success: true,
            result: [
              {
                id: 'cf_recovered_1',
                hostname: 'shop.example.com',
                status: 'pending',
              },
            ],
          }),
          { status: 200 }
        );
      }
    );

    const sweep1 = await reconcileDeletingBinding(initial, {
      cfConfig: {
        apiToken: 'tok',
        zoneId: 'zone_1',
        fetchImpl: lostDeleteFetch,
      },
      writer,
    });
    expect(sweep1.released).toBe(false);
    expect(sweep1.binding.cloudflare_hostname_id).toBe('cf_recovered_1');
    expect(events.indexOf('record:indeterminate:cf_recovered_1')).toBeLessThan(
      events.indexOf('cf:DELETE')
    );

    // Sweep 2: Cloudflare now returns 404 for the persisted ID -> terminal deleted & released
    const cf404Fetch = vi.fn(async () => new Response('', { status: 404 }));
    const sweep2 = await reconcileDeletingBinding(sweep1.binding, {
      cfConfig: {
        apiToken: 'tok',
        zoneId: 'zone_1',
        fetchImpl: cf404Fetch,
      },
      writer,
    });
    expect(sweep2.released).toBe(true);
    expect(sweep2.binding.cloudflare_create_state).toBe('deleted');
  });

  it('treats 404 on a known Cloudflare hostname ID and confirmed Vercel domain as terminal, while preserving unresolved Vercel creates', async () => {
    const confirmedInitial = makeBinding({
      lifecycle_state: 'deleting_reconciling',
      cloudflare_hostname_id: 'cf_known_1',
      cloudflare_create_state: 'indeterminate',
      vercel_create_state: 'confirmed',
    });
    const confirmedWriter = makeWriter(confirmedInitial);

    const cf404Fetch = vi.fn(async () => new Response('', { status: 404 }));
    const vercelClient = {
      addDomain: vi.fn(),
      verifyDomain: vi.fn(),
      removeDomain: vi.fn(async () => {
        throw new Error('Domain not found (404)');
      }),
    };

    const confirmedRes = await reconcileDeletingBinding(confirmedInitial, {
      cfConfig: { apiToken: 'tok', zoneId: 'zone_1', fetchImpl: cf404Fetch },
      writer: confirmedWriter,
      vercelClient,
    });
    expect(confirmedRes.released).toBe(true);
    expect(confirmedRes.binding.cloudflare_create_state).toBe('deleted');
    expect(confirmedRes.binding.vercel_create_state).toBe('deleted');

    // Unresolved Vercel create receiving 404 must stay indeterminate and NOT release
    const unresolvedInitial = makeBinding({
      lifecycle_state: 'deleting_reconciling',
      cloudflare_create_state: 'deleted',
      vercel_create_state: 'indeterminate',
    });
    const unresolvedWriter = makeWriter(unresolvedInitial);
    const unresolvedRes = await reconcileDeletingBinding(unresolvedInitial, {
      cfConfig: { apiToken: 'tok', zoneId: 'zone_1', fetchImpl: cf404Fetch },
      writer: unresolvedWriter,
      vercelClient,
    });
    expect(unresolvedRes.released).toBe(false);
    expect(unresolvedRes.binding.vercel_create_state).toBe('indeterminate');
  });

  it('preserves confirmed Vercel creation across a lost DELETE response so a subsequent 404 still finalizes deletion', async () => {
    const initial = makeBinding({
      lifecycle_state: 'deleting',
      cloudflare_create_state: 'deleted',
      vercel_create_state: 'confirmed',
    });
    const writer = makeWriter(initial);

    // Sweep 1: Vercel DELETE times out after deleting -> stays confirmed (not indeterminate)
    const timeoutVercel = {
      addDomain: vi.fn(),
      verifyDomain: vi.fn(),
      removeDomain: vi.fn(async () => {
        throw new Error('network timeout after delete');
      }),
    };
    const sweep1 = await reconcileDeletingBinding(initial, {
      cfConfig: { apiToken: 'tok', zoneId: 'zone_1' },
      writer,
      vercelClient: timeoutVercel,
    });
    expect(sweep1.released).toBe(false);
    expect(sweep1.binding.vercel_create_state).toBe('confirmed');

    // Sweep 2: Vercel returns 404 -> terminal deleted and hostname released
    const notFoundVercel = {
      addDomain: vi.fn(),
      verifyDomain: vi.fn(),
      removeDomain: vi.fn(async () => {
        throw new Error('Domain not found (404)');
      }),
    };
    const sweep2 = await reconcileDeletingBinding(sweep1.binding, {
      cfConfig: { apiToken: 'tok', zoneId: 'zone_1' },
      writer,
      vercelClient: notFoundVercel,
    });
    expect(sweep2.released).toBe(true);
    expect(sweep2.binding.vercel_create_state).toBe('deleted');
  });
});
