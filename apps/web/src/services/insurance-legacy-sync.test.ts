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

import {
  LegacySyncUnauthorizedError,
  syncLegacyMyCoverPolicies,
} from './insurance-legacy-sync';
import {
  fetchAllMerchantCustomers,
  fetchAllMerchantPoliciesWithMyCoverId,
  MAX_LEGACY_SYNC_DB_PAGES,
} from './insurance-legacy-sync-queries';

function makeRangeQuery<T>(rows: T[]) {
  return {
    order: () => ({
      range: async (from: number, to: number) => ({
        data: rows.slice(from, to + 1),
        error: null,
      }),
    }),
  };
}

describe('insurance-legacy-sync service', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetMyCoverAuthorizedMerchantId.mockReturnValue(undefined);
    mockCreateMyCoverClient.mockReturnValue({
      listPolicies: mockListPolicies,
    });
  });

  it('imports active MyCover policies unlinked (deferring customer_id to verified-email claim RPC) and preserves existing rows', async () => {
    const insertedRows: unknown[] = [];
    const updatedRows: Array<{ id: string; patch: unknown }> = [];

    mockListPolicies.mockResolvedValueOnce({
      total_result: 2,
      policies: [
        {
          id: 'mc-pol-new',
          policy_number: 'MCA-NEW-1',
          is_active: true,
          customer_id: 'mc-cust-1',
          purchase_id: 'mc-pur-1',
          product_id: 'eec0711c-1e4a-453b-a26c-2726e0a1a7cc',
          provider_id: 'prov-1',
          amount: '50000',
          start_date: '2026-09-01',
          expiration_date: '2027-09-01',
          certificate_url: 'https://mycover.ai/cert1.pdf',
          customer: {
            email: 'ADA@Example.com',
            first_name: 'Ada',
            last_name: 'Okafor',
            phone_number: '2348011112222',
          },
          device_make: 'Apple',
          device_model: 'iPhone 15',
        },
        {
          id: 'mc-pol-existing',
          policy_number: 'MCA-EX-2',
          is_active: true,
          customer_id: 'mc-cust-2',
          purchase_id: 'mc-pur-2',
          product_id: 'eec0711c-1e4a-453b-a26c-2726e0a1a7cc',
          provider_id: 'prov-1',
          amount: '30000',
          start_date: '2026-08-01',
          expiration_date: '2027-08-01',
          certificate_url: null,
          customer_email: 'other@example.com',
        },
      ],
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
                not: () =>
                  makeRangeQuery([
                    {
                      id: 'db-ex-1',
                      mycover_policy_id: 'mc-pol-existing',
                      customer_id: null,
                    },
                  ]),
              }),
            }),
            insert: async (payload: unknown) => {
              insertedRows.push(payload);
              return { error: null };
            },
            update: (patch: unknown) => ({
              eq: async (_col: string, id: string) => {
                updatedRows.push({ id, patch });
                return { error: null };
              },
            }),
          };
        }
        return {
          select: () => ({
            eq: () =>
              makeRangeQuery([
                {
                  id: 'cust-ada',
                  email: 'ada@example.com',
                  first_name: 'Ada',
                  last_name: 'Okafor',
                  phone: '08011112222',
                },
              ]),
          }),
        };
      }),
    } as unknown as SupabaseClient;

    const summary = await syncLegacyMyCoverPolicies(supabase, 'merch-1');

    expect(summary).toEqual({
      fetched: 2,
      imported: 1,
      updated: 1,
      matchedCustomers: 0,
      unmatched: 1,
      totalAvailable: 2,
      truncated: false,
    });
    expect(insertedRows).toHaveLength(1);
    expect(insertedRows[0]).toMatchObject({
      order_id: null,
      customer_id: null,
      customer_email: 'ada@example.com',
      source: 'mycover_import',
      mycover_policy_id: 'mc-pol-new',
    });
    expect(updatedRows).toHaveLength(1);
    expect(updatedRows[0].id).toBe('db-ex-1');
  });

  it('extracts customer and device metadata from real v2 /policies top-level and mca_payload shape', async () => {
    const insertedRows: unknown[] = [];
    mockListPolicies.mockResolvedValueOnce({
      total_result: 1,
      policies: [
        {
          id: '7d00640e-b491-4fa8-b2cb-7c65098cd050',
          policy_number: 'TESTACC/AR/12/2026/HQ/9730',
          is_active: true,
          customer_id: '164b717d-1877-4c5f-9090-354ee427fa0f',
          purchase_id: '3e592b5e-f6b9-4bc2-887a-c0aff9b16a0f',
          product_id: 'eec0711c-1e4a-453b-a26c-2726e0a1a7cc',
          provider_id: 'f029cc0c-9eb8-41b3-82b1-a9cc26fde03f',
          amount: '7500.0000',
          start_date: '2026-12-07T04:35:24.000Z',
          expiration_date: '2027-12-07T04:35:24.000Z',
          certificate_url:
            'https://s3.eu-west-2.amazonaws.com/covergenius/production/7d00640e.pdf',
          first_name: 'Ada',
          last_name: 'Okafor',
          email: 'ada@example.com',
          phone_number: '2348011112222',
          meta: { sum_insured: 150000 },
          mca_payload: {
            device_make: 'Apple',
            device_model: 'iPhone 16 Pro',
            device_type: 'Phone',
            serial_number: '356938099887766',
            imei: '356938099887766',
            value: 150000,
          },
          provider: { organization_name: 'Sovereign Trust Insurance Plc' },
        },
      ],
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
                not: () => makeRangeQuery([]),
              }),
            }),
            insert: async (payload: unknown) => {
              insertedRows.push(payload);
              return { error: null };
            },
          };
        }
        return {
          select: () => ({
            eq: () =>
              makeRangeQuery([
                {
                  id: 'cust-ada',
                  email: 'ada@example.com',
                  first_name: 'Ada',
                  last_name: 'Okafor',
                  phone: '08011112222',
                },
              ]),
          }),
        };
      }),
    } as unknown as SupabaseClient;

    const summary = await syncLegacyMyCoverPolicies(supabase, 'merch-1');
    expect(summary).toEqual({
      fetched: 1,
      imported: 1,
      updated: 0,
      matchedCustomers: 0,
      unmatched: 1,
      totalAvailable: 1,
      truncated: false,
    });
    expect(insertedRows[0]).toMatchObject({
      customer_id: null,
      customer_email: 'ada@example.com',
      coverage_amount: 150000,
      items_insured: {
        product_name: 'Apple iPhone 16 Pro',
        imei: '356938099887766',
        serial_number: '356938099887766',
      },
    });
  });

  it('rejects unauthorized merchants before calling MyCover listPolicies', async () => {
    const supabase = {
      from: vi.fn(() => ({
        select: () => ({
          eq: () => ({
            maybeSingle: async () => ({
              data: { id: 'merch-other', slug: 'other-store' },
              error: null,
            }),
          }),
        }),
      })),
    } as unknown as SupabaseClient;

    await expect(
      syncLegacyMyCoverPolicies(supabase, 'merch-other')
    ).rejects.toBeInstanceOf(LegacySyncUnauthorizedError);
    expect(mockListPolicies).not.toHaveBeenCalled();
  });

  it('authorizes configured MYCOVER_AUTHORIZED_MERCHANT_ID even when slug is not ogabassey', async () => {
    mockGetMyCoverAuthorizedMerchantId.mockReturnValue('merch-configured');
    mockListPolicies.mockResolvedValueOnce({ total_result: 0, policies: [] });

    const supabase = {
      from: vi.fn((table: string) => {
        if (table === 'merchants') {
          return {
            select: () => ({
              eq: () => ({
                maybeSingle: async () => ({
                  data: { id: 'merch-configured', slug: 'custom-slug' },
                  error: null,
                }),
              }),
            }),
          };
        }
        if (table === 'customers') {
          return {
            select: () => ({
              eq: () => makeRangeQuery([]),
            }),
          };
        }
        return {
          select: () => ({
            eq: () => ({
              is: () => ({ in: () => makeRangeQuery([]) }),
              not: () => makeRangeQuery([]),
            }),
          }),
        };
      }),
    } as unknown as SupabaseClient;

    await expect(
      syncLegacyMyCoverPolicies(supabase, 'merch-configured')
    ).resolves.toMatchObject({ fetched: 0, imported: 0, truncated: false });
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
                not: () => makeRangeQuery([]),
              }),
            }),
            insert: async () => ({ error: null }),
          };
        }
        return {
          select: () => ({
            eq: () => makeRangeQuery([]),
          }),
        };
      }),
    } as unknown as SupabaseClient;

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

    const insertedRows: unknown[] = [];
    const updatedRows: Array<{ id: string; patch: unknown }> = [];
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
                not: () => makeRangeQuery(existingPolicies),
              }),
            }),
            insert: async (payload: unknown) => {
              insertedRows.push(payload);
              return { error: null };
            },
            update: (patch: unknown) => ({
              eq: async (_col: string, id: string) => {
                updatedRows.push({ id, patch });
                return { error: null };
              },
            }),
          };
        }
        return {
          select: () => ({
            eq: () => makeRangeQuery(customers),
          }),
        };
      }),
    } as unknown as SupabaseClient;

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

  it('leaves policies unmatched when merchant customers share a duplicate email', async () => {
    mockListPolicies.mockResolvedValueOnce({
      total_result: 1,
      policies: [
        {
          id: 'mc-pol-ambig',
          is_active: true,
          customer_id: 'mc-cust-1',
          product_id: 'eec0711c-1e4a-453b-a26c-2726e0a1a7cc',
          amount: '50000',
          email: 'shared@example.com',
        },
      ],
    });

    const insertedRows: Record<string, unknown>[] = [];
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
                not: () => makeRangeQuery([]),
              }),
            }),
            insert: async (payload: Record<string, unknown>) => {
              insertedRows.push(payload);
              return { error: null };
            },
          };
        }
        return {
          select: () => ({
            eq: () =>
              makeRangeQuery([
                {
                  id: 'cust-dup-1',
                  email: 'shared@example.com',
                  first_name: 'First',
                  last_name: 'User',
                  phone: null,
                },
                {
                  id: 'cust-dup-2',
                  email: 'SHARED@example.com',
                  first_name: 'Second',
                  last_name: 'User',
                  phone: null,
                },
              ]),
          }),
        };
      }),
    } as unknown as SupabaseClient;

    const summary = await syncLegacyMyCoverPolicies(supabase, 'merch-1');
    expect(summary.imported).toBe(1);
    expect(summary.matchedCustomers).toBe(0);
    expect(summary.unmatched).toBe(1);
    expect(insertedRows[0]?.customer_id).toBeNull();
  });

  it('preserves terminal status, keeps existing expiry when omitted, and resets reminder on changed future expiry', async () => {
    const existingRows = [
      {
        id: 'db-cancelled',
        mycover_policy_id: 'mc-cancelled',
        customer_id: 'cust-1',
        status: 'cancelled',
        policy_expiry_date: '2026-06-01T00:00:00Z',
      },
      {
        id: 'db-omit-expiry',
        mycover_policy_id: 'mc-omit-expiry',
        customer_id: 'cust-1',
        status: 'active',
        policy_expiry_date: '2027-08-01T00:00:00Z',
      },
      {
        id: 'db-renewed',
        mycover_policy_id: 'mc-renewed',
        customer_id: 'cust-1',
        status: 'active',
        policy_expiry_date: '2027-01-01T00:00:00Z',
      },
    ];

    mockListPolicies.mockResolvedValueOnce({
      total_result: 3,
      policies: [
        {
          id: 'mc-cancelled',
          is_active: true,
          customer_id: 'mc-cust-1',
          product_id: 'eec0711c-1e4a-453b-a26c-2726e0a1a7cc',
          amount: '50000',
          expiration_date: '2028-09-01T00:00:00Z',
        },
        {
          id: 'mc-omit-expiry',
          is_active: true,
          customer_id: 'mc-cust-1',
          product_id: 'eec0711c-1e4a-453b-a26c-2726e0a1a7cc',
          amount: '50000',
        },
        {
          id: 'mc-renewed',
          is_active: true,
          customer_id: 'mc-cust-1',
          product_id: 'eec0711c-1e4a-453b-a26c-2726e0a1a7cc',
          amount: '50000',
          expiration_date: '2028-12-01T00:00:00Z',
        },
      ],
    });

    const updatedRows: Array<{ id: string; patch: Record<string, unknown> }> =
      [];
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
                not: () => makeRangeQuery(existingRows),
              }),
            }),
            update: (patch: Record<string, unknown>) => ({
              eq: async (_col: string, id: string) => {
                updatedRows.push({ id, patch });
                return { error: null };
              },
            }),
          };
        }
        return {
          select: () => ({
            eq: () => makeRangeQuery([]),
          }),
        };
      }),
    } as unknown as SupabaseClient;

    await syncLegacyMyCoverPolicies(supabase, 'merch-1');

    expect(updatedRows.find((r) => r.id === 'db-cancelled')).toBeUndefined();

    const omitExpiryPatch = updatedRows.find(
      (r) => r.id === 'db-omit-expiry'
    )?.patch;
    expect(omitExpiryPatch).toMatchObject({ status: 'active' });
    expect(omitExpiryPatch).not.toHaveProperty('policy_expiry_date');
    expect(omitExpiryPatch).not.toHaveProperty('certificate_url');

    const renewedPatch = updatedRows.find((r) => r.id === 'db-renewed')?.patch;
    expect(renewedPatch).toMatchObject({
      status: 'active',
      policy_expiry_date: '2028-12-01T00:00:00Z',
      expiry_reminder_sent_at: null,
    });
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
    const insertedRows: unknown[] = [];
    const reconciledUpdates: Array<{ patch: unknown; id: string }> = [];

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
                not: () => makeRangeQuery([]),
                is: () => ({
                  in: () =>
                    makeRangeQuery([
                      {
                        id: 'pending-row-1',
                        mycover_reference_id: 'baci-act-order-1-item-1',
                        mycover_request_id: 'req-issued-1',
                        mycover_purchase_id: null,
                        status: 'processing',
                        policy_expiry_date: null,
                      },
                    ]),
                }),
              }),
            }),
            insert: async (payload: unknown) => {
              insertedRows.push(payload);
              return { error: null };
            },
            update: (patch: unknown) => ({
              eq: (_col: string, id: string) => ({
                is: () => ({
                  in: async () => {
                    reconciledUpdates.push({ patch, id });
                    return { error: null };
                  },
                }),
              }),
            }),
          };
        }
        return {
          select: () => ({
            eq: () => makeRangeQuery([]),
          }),
        };
      }),
    } as unknown as SupabaseClient;

    const summary = await syncLegacyMyCoverPolicies(supabase, 'merch-1');

    expect(insertedRows).toHaveLength(0);
    expect(reconciledUpdates).toEqual([
      {
        id: 'pending-row-1',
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
    const insertedRows: unknown[] = [];
    const reconciledUpdates: Array<{
      patch: unknown;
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
                not: () => makeRangeQuery([]),
                is: () => ({
                  in: () =>
                    makeRangeQuery([
                      {
                        id: 'active-incomplete-1',
                        mycover_reference_id: 'baci-act-order-inc-item-1',
                        mycover_request_id: 'req-inc-1',
                        mycover_purchase_id: 'mc-pur-inc-1',
                        status: 'active',
                        policy_expiry_date: null,
                      },
                    ]),
                }),
              }),
            }),
            insert: async (payload: unknown) => {
              insertedRows.push(payload);
              return { error: null };
            },
            update: (patch: unknown) => ({
              eq: (_col: string, id: string) => ({
                is: () => ({
                  in: async (_statusCol: string, statuses: string[]) => {
                    reconciledUpdates.push({ patch, id, statuses });
                    return { error: null };
                  },
                }),
              }),
            }),
          };
        }
        return {
          select: () => ({
            eq: () => makeRangeQuery([]),
          }),
        };
      }),
    } as unknown as SupabaseClient;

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

  it('refreshes pending inspection fields and claim_link when re-syncing existing policies without downgrading completed inspections', async () => {
    const updatedRows: Array<{ id: string; patch: Record<string, unknown> }> =
      [];

    mockListPolicies.mockResolvedValueOnce({
      total_result: 2,
      policies: [
        {
          id: 'mc-pending-upgraded',
          policy_number: 'MC-UPG-1',
          is_active: true,
          customer_id: 'mc-cust-1',
          purchase_id: 'mc-pur-1',
          product_id: 'eec0711c-1e4a-453b-a26c-2726e0a1a7cc',
          provider_id: 'prov-1',
          amount: '50000',
          expiration_date: '2028-09-01T00:00:00Z',
          is_approved: true,
          sdk: {
            claim_link: 'https://mycover.ai/purchase?q=claim-upgraded',
          },
        },
        {
          id: 'mc-already-completed',
          policy_number: 'MC-CMP-2',
          is_active: true,
          customer_id: 'mc-cust-2',
          purchase_id: 'mc-pur-2',
          product_id: 'eec0711c-1e4a-453b-a26c-2726e0a1a7cc',
          provider_id: 'prov-1',
          amount: '50000',
          expiration_date: '2028-09-01T00:00:00Z',
          is_approved: false,
        },
      ],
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
                not: () =>
                  makeRangeQuery([
                    {
                      id: 'db-pending-1',
                      mycover_policy_id: 'mc-pending-upgraded',
                      customer_id: 'cust-1',
                      status: 'active',
                      policy_expiry_date: '2028-09-01T00:00:00Z',
                      inspection_status: 'pending',
                    },
                    {
                      id: 'db-completed-2',
                      mycover_policy_id: 'mc-already-completed',
                      customer_id: 'cust-2',
                      status: 'active',
                      policy_expiry_date: '2028-09-01T00:00:00Z',
                      inspection_status: 'completed',
                    },
                  ]),
              }),
            }),
            update: (patch: Record<string, unknown>) => ({
              eq: async (_col: string, id: string) => {
                updatedRows.push({ id, patch });
                return { error: null };
              },
            }),
          };
        }
        return {
          select: () => ({
            eq: () => makeRangeQuery([]),
          }),
        };
      }),
    } as unknown as SupabaseClient;

    const summary = await syncLegacyMyCoverPolicies(supabase, 'merch-1');

    expect(summary.updated).toBe(2);
    expect(
      updatedRows.find((r) => r.id === 'db-pending-1')?.patch
    ).toMatchObject({
      inspection_status: 'completed',
      claim_link: 'https://mycover.ai/purchase?q=claim-upgraded',
    });
    const completedPatch = updatedRows.find(
      (r) => r.id === 'db-completed-2'
    )?.patch;
    expect(completedPatch).not.toHaveProperty('inspection_status');
    expect(completedPatch).not.toHaveProperty('inspection_link');
    expect(completedPatch).not.toHaveProperty('claim_link');
  });
});
