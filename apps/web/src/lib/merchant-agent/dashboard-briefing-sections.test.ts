import { describe, expect, it, vi } from 'vitest';
import type { MerchantAgentAuthContext } from './auth-context';
import {
  computeBriefingDateBoundaries,
  fetchBriefingLowStock,
  resolveBranchScope,
} from './dashboard-briefing-sections';

function makeCtx(options: {
  branchRow?: { id: string; name: string } | null;
  lowStockData?: { count: number; sampleNames: unknown } | null;
  lowStockError?: { message: string } | null;
}): MerchantAgentAuthContext {
  return {
    supabase: {
      from: () => ({
        select: () => ({
          eq: () => ({
            eq: () => ({
              maybeSingle: async () => ({
                data: options.branchRow ?? null,
                error: null,
              }),
            }),
          }),
        }),
      }),
      rpc: vi.fn(async () => ({
        data: options.lowStockData ?? null,
        error: options.lowStockError ?? null,
      })),
    } as unknown as MerchantAgentAuthContext['supabase'],
    userId: 'u-1',
    merchantId: 'm-1',
    merchantSlug: 'pilot',
    businessName: 'Pilot',
    access: {
      merchantId: 'm-1',
      role: 'owner',
      isOwner: true,
      isStaff: false,
      permissions: { full_access: { all: true } },
    },
    merchantMeta: {
      currency: 'NGN',
      supportEmail: null,
      emailSenderName: null,
      taxIdentificationNumber: null,
      cacRcNumber: null,
    },
  };
}

describe('dashboard-briefing-sections', () => {
  it('computes local todayStart and monthStart boundaries from timezone offset', () => {
    // 2026-05-15T00:30:00Z with UTC+1 (offset -60) is 01:30 local -> todayStart is 2026-05-14T23:00:00Z
    const { todayStart, monthStart } = computeBriefingDateBoundaries(
      -60,
      new Date('2026-05-15T00:30:00.000Z')
    );
    expect(todayStart.toISOString()).toBe('2026-05-14T23:00:00.000Z');
    expect(monthStart.toISOString()).toBe('2026-04-30T23:00:00.000Z');
  });

  it('resolves merchant-owned branch scope and rejects missing branches', async () => {
    const owned = await resolveBranchScope(
      makeCtx({ branchRow: { id: 'b-1', name: 'Ikeja' } }),
      'b-1'
    );
    expect(owned).toEqual({ branchId: 'b-1', branchName: 'Ikeja' });

    await expect(
      resolveBranchScope(makeCtx({ branchRow: null }), 'b-missing')
    ).rejects.toThrow('BRANCH_NOT_FOUND');
  });

  it('returns low-stock summary samples capped to 5 and marks unavailable on RPC error', async () => {
    const ok = await fetchBriefingLowStock(
      makeCtx({
        lowStockData: {
          count: 7,
          sampleNames: ['A', 'B', 'C', 'D', 'E', 'F', 123],
        },
      })
    );
    expect(ok).toEqual({
      authorized: true,
      scope: 'merchant_wide',
      branchName: null,
      count: 7,
      threshold: 5,
      sampleNames: ['A', 'B', 'C', 'D', 'E'],
    });

    const err = await fetchBriefingLowStock(
      makeCtx({ lowStockError: { message: 'timeout' } })
    );
    expect(err).toEqual({
      authorized: true,
      unavailable: true,
      scope: 'merchant_wide',
      branchName: null,
    });
  });
});
