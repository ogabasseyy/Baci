// @vitest-environment node

import type { SupabaseClient } from '@supabase/supabase-js';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mockListPolicies = vi.fn();
const mockCreateMyCoverClient = vi.fn();
const mockGetMyCoverAuthorizedMerchantId = vi.fn();

vi.mock('@/lib/insurance/config', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('@/lib/insurance/config')>();
  return {
    ...actual,
    getMyCoverAuthorizedMerchantId: () => mockGetMyCoverAuthorizedMerchantId(),
  };
});

vi.mock('@/lib/mycover', () => ({
  createMyCoverClient: () => mockCreateMyCoverClient(),
  MYCOVER_PRODUCTS: {
    'eec0711c-1e4a-453b-a26c-2726e0a1a7cc': {
      name: 'Gadget Cover V2',
      providerName: 'Sovereign Trust Insurance Plc',
      category: 'gadget',
    },
  },
}));

vi.mock('@/lib/logger', () => ({
  logger: { warn: vi.fn(), error: vi.fn(), info: vi.fn() },
}));

import { syncLegacyMyCoverPolicies } from './insurance-legacy-sync';
import { makeLegacySyncSupabaseMock } from './insurance-legacy-sync.test-support';
import {
  fetchAllMerchantCustomers,
  fetchAllMerchantPoliciesWithMyCoverId,
} from './insurance-legacy-sync-queries';

describe('insurance-legacy-sync pagination boundaries', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetMyCoverAuthorizedMerchantId.mockReturnValue(undefined);
    mockCreateMyCoverClient.mockReturnValue({
      listPolicies: mockListPolicies,
    });
  });

  it('flags truncated summary when total_result exceeds MAX_LEGACY_SYNC_PAGES * 50', async () => {
    mockListPolicies.mockImplementation(async () => ({
      total_result: 6000,
      policies: Array.from({ length: 50 }, (_, idx) => ({
        id: `mc-pol-${Math.random()}-${idx}`,
        is_active: true,
        customer_id: 'mc-cust',
        product_id: 'eec0711c-1e4a-453b-a26c-2726e0a1a7cc',
        amount: '50000',
      })),
    }));

    const supabase = makeLegacySyncSupabaseMock({
      insertedRows: [],
    });

    const summary = await syncLegacyMyCoverPolicies(supabase, 'merch-1');
    expect(mockListPolicies).toHaveBeenCalledTimes(100);
    expect(summary.fetched).toBe(5000);
    expect(summary.totalAvailable).toBe(6000);
    expect(summary.truncated).toBe(true);
  });

  it('paginates existing policies and customers past 1000 rows without re-inserting page-2 records', async () => {
    const existingPolicies = [
      ...Array.from({ length: 1000 }, (_, i) => ({
        id: `db-pol-${i}`,
        mycover_policy_id: `mc-other-${i}`,
        customer_id: null,
      })),
      {
        id: 'db-pol-page2',
        mycover_policy_id: 'mc-pol-page2',
        customer_id: null,
      },
    ];
    const customers = [
      ...Array.from({ length: 1000 }, (_, i) => ({
        id: `cust-${i}`,
        email: `user${i}@example.com`,
        first_name: 'User',
        last_name: `${i}`,
        phone: null,
      })),
      {
        id: 'cust-page2',
        email: 'page2@example.com',
        first_name: 'Page',
        last_name: 'Two',
        phone: '08099990000',
      },
    ];

    mockListPolicies.mockResolvedValueOnce({
      total_result: 2,
      policies: [
        {
          id: 'mc-pol-page2',
          is_active: true,
          customer_id: 'mc-cust-page2',
          product_id: 'eec0711c-1e4a-453b-a26c-2726e0a1a7cc',
          amount: '50000',
          email: 'page2@example.com',
        },
        {
          id: 'mc-pol-page2-new',
          is_active: true,
          customer_id: 'mc-cust-page2',
          product_id: 'eec0711c-1e4a-453b-a26c-2726e0a1a7cc',
          amount: '50000',
          email: 'page2@example.com',
        },
      ],
    });

    const insertedRows: Record<string, unknown>[] = [];
    const updatedRows: Array<{ id: string; patch: Record<string, unknown> }> =
      [];
    const supabase = makeLegacySyncSupabaseMock({
      existingPolicies,
      customers,
      insertedRows,
      updatedRows,
    });

    const summary = await syncLegacyMyCoverPolicies(supabase, 'merch-1');
    expect(insertedRows).toHaveLength(1);
    expect(updatedRows).toEqual([
      {
        id: 'db-pol-page2',
        patch: expect.objectContaining({
          status: 'active',
        }),
      },
    ]);
    expect(updatedRows[0]?.patch).not.toHaveProperty('customer_id');
    expect(summary.updated).toBe(1);
    expect(summary.imported).toBe(1);
    expect(summary.matchedCustomers).toBe(0);
    expect(summary.unmatched).toBe(1);
  });

  it('bounds DB policy and customer pagination to maxPages and surfaces truncated flag', async () => {
    let policyRangeCalls = 0;
    const boundedPolicyDb = {
      from: () => ({
        select: () => ({
          eq: () => ({
            not: () => ({
              order: () => ({
                range: async (from: number, to: number) => {
                  policyRangeCalls++;
                  const count = to - from + 1;
                  return {
                    data: Array.from({ length: count }, (_, idx) => ({
                      id: `pol-${from + idx}`,
                      mycover_policy_id: `mc-${from + idx}`,
                      customer_id: null,
                    })),
                    error: null,
                  };
                },
              }),
            }),
          }),
        }),
      }),
    } as unknown as SupabaseClient;

    const polCapResult = await fetchAllMerchantPoliciesWithMyCoverId(
      boundedPolicyDb,
      'merch-1',
      2,
      3
    );
    expect(policyRangeCalls).toBe(3);
    expect(polCapResult.rows).toHaveLength(6);
    expect(polCapResult.truncated).toBe(true);

    const shortCustomerDb = {
      from: () => ({
        select: () => ({
          eq: () => ({
            order: () => ({
              range: async () => ({
                data: [
                  {
                    id: 'cust-1',
                    email: 'ada@example.com',
                    first_name: 'Ada',
                    last_name: 'Okafor',
                    phone: null,
                  },
                ],
                error: null,
              }),
            }),
          }),
        }),
      }),
    } as unknown as SupabaseClient;

    const custResult = await fetchAllMerchantCustomers(
      shortCustomerDb,
      'merch-1',
      2,
      3
    );
    expect(custResult.truncated).toBe(false);
    expect(custResult.rows).toHaveLength(1);
  });
});
