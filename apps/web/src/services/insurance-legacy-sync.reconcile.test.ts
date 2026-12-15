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
import {
  makeLegacySyncSupabaseMock,
  makeRangeQuery,
} from './insurance-legacy-sync.test-support';
import { MAX_LEGACY_SYNC_DB_PAGES } from './insurance-legacy-sync-queries';

describe('insurance-legacy-sync reconciliation & DB limits', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetMyCoverAuthorizedMerchantId.mockReturnValue(undefined);
    mockCreateMyCoverClient.mockReturnValue({
      listPolicies: mockListPolicies,
    });
  });

  it('reports summary.truncated=true when DB scans hit MAX_LEGACY_SYNC_DB_PAGES without reading unbounded pages', async () => {
    let policyPagesRead = 0;
    let customerPagesRead = 0;

    mockListPolicies.mockResolvedValueOnce({
      total_result: 0,
      policies: [],
    });

    const supabase = {
      from: vi.fn((table: string) => {
        if (table === 'merchants') {
          return {
            select: () => ({
              eq: () => ({
                maybeSingle: async () => ({
                  data: { id: 'merch-1', slug: 'ogabassey' },
                  error: null,
                }),
              }),
            }),
          };
        }
        if (table === 'order_insurance_policies') {
          return {
            select: () => ({
              eq: () => ({
                is: () => ({ in: () => makeRangeQuery([]) }),
                not: () => ({
                  order: () => ({
                    range: async (from: number, to: number) => {
                      policyPagesRead++;
                      const count = to - from + 1;
                      return {
                        data: Array.from({ length: count }, (_, idx) => ({
                          id: `db-pol-${from + idx}`,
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
          };
        }
        return {
          select: () => ({
            eq: () => ({
              order: () => ({
                range: async () => {
                  customerPagesRead++;
                  return { data: [], error: null };
                },
              }),
            }),
          }),
        };
      }),
    } as unknown as SupabaseClient;

    const summary = await syncLegacyMyCoverPolicies(supabase, 'merch-1');

    expect(policyPagesRead).toBe(MAX_LEGACY_SYNC_DB_PAGES);
    expect(customerPagesRead).toBe(0);
    expect(summary.truncated).toBe(true);
  });

  it('reconciles a matching local processing row in place instead of inserting a duplicate legacy policy', async () => {
    const insertedRows: Record<string, unknown>[] = [];
    const reconciledUpdates: Array<{
      patch: Record<string, unknown>;
      id: string;
      statuses: string[];
    }> = [];

    mockListPolicies.mockResolvedValueOnce({
      total_result: 1,
      policies: [
        {
          id: 'mc-pol-issued',
          policy_number: 'MC-ISSUED-1',
          is_active: true,
          customer_id: 'mc-cust-1',
          purchase_id: 'mc-pur-1',
          reference_id: 'baci-act-order-1-item-1',
          request_id: 'req-issued-1',
          product_id: 'eec0711c-1e4a-453b-a26c-2726e0a1a7cc',
          provider_id: 'prov-1',
          amount: '50000',
          start_date: '2026-09-01T00:00:00Z',
          expiration_date: '2028-09-01T00:00:00Z',
          certificate_url: 'https://mycover.ai/cert-issued.pdf',
        },
      ],
    });

    const supabase = makeLegacySyncSupabaseMock({
      incompletePolicies: [
        {
          id: 'pending-row-1',
          mycover_reference_id: 'baci-act-order-1-item-1',
          mycover_request_id: 'req-issued-1',
          mycover_purchase_id: null,
          status: 'processing',
          policy_expiry_date: null,
        },
      ],
      insertedRows,
      reconciledUpdates,
    });

    const summary = await syncLegacyMyCoverPolicies(supabase, 'merch-1');

    expect(insertedRows).toHaveLength(0);
    expect(reconciledUpdates).toEqual([
      {
        id: 'pending-row-1',
        statuses: ['processing', 'active'],
        patch: expect.objectContaining({
          mycover_policy_id: 'mc-pol-issued',
          mycover_policy_number: 'MC-ISSUED-1',
          mycover_purchase_id: 'mc-pur-1',
          status: 'active',
          activation_failure_reason: null,
        }),
      },
    ]);
    expect(summary).toMatchObject({
      fetched: 1,
      imported: 0,
      updated: 1,
    });
  });

  it('reconciles metadata-incomplete active rows without mycover_policy_id in place instead of importing duplicates', async () => {
    const insertedRows: Record<string, unknown>[] = [];
    const reconciledUpdates: Array<{
      patch: Record<string, unknown>;
      id: string;
      statuses: string[];
    }> = [];

    mockListPolicies.mockResolvedValueOnce({
      total_result: 1,
      policies: [
        {
          id: 'mc-pol-incomplete-1',
          policy_number: 'MC-INC-1',
          is_active: true,
          customer_id: 'mc-cust-1',
          purchase_id: 'mc-pur-inc-1',
          reference_id: 'baci-act-order-inc-item-1',
          request_id: 'req-inc-1',
          product_id: 'eec0711c-1e4a-453b-a26c-2726e0a1a7cc',
          provider_id: 'prov-1',
          amount: '50000',
          start_date: '2026-09-01T00:00:00Z',
          expiration_date: '2028-09-01T00:00:00Z',
          certificate_url: 'https://mycover.ai/cert-inc.pdf',
        },
      ],
    });

    const supabase = makeLegacySyncSupabaseMock({
      incompletePolicies: [
        {
          id: 'active-incomplete-1',
          mycover_reference_id: 'baci-act-order-inc-item-1',
          mycover_request_id: 'req-inc-1',
          mycover_purchase_id: 'mc-pur-inc-1',
          status: 'active',
          policy_expiry_date: null,
        },
      ],
      insertedRows,
      reconciledUpdates,
    });

    const summary = await syncLegacyMyCoverPolicies(supabase, 'merch-1');

    expect(insertedRows).toHaveLength(0);
    expect(reconciledUpdates).toEqual([
      {
        id: 'active-incomplete-1',
        statuses: ['processing', 'active'],
        patch: expect.objectContaining({
          mycover_policy_id: 'mc-pol-incomplete-1',
          mycover_policy_number: 'MC-INC-1',
          mycover_purchase_id: 'mc-pur-inc-1',
          status: 'active',
        }),
      },
    ]);
    expect(summary).toMatchObject({
      fetched: 1,
      imported: 0,
      updated: 1,
    });
  });
});
