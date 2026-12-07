// @vitest-environment node

import type { SupabaseClient } from '@supabase/supabase-js';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mockListPolicies = vi.fn();
const mockCreateMyCoverClient = vi.fn();
const mockGetMyCoverAuthorizedMerchantId = vi.fn();

vi.mock('@/env', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/env')>();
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

describe('insurance-legacy-sync service', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetMyCoverAuthorizedMerchantId.mockReturnValue(undefined);
    mockCreateMyCoverClient.mockReturnValue({
      listPolicies: mockListPolicies,
    });
  });

  it('imports active MyCover policies, links matching customer emails, and preserves existing rows', async () => {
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
                not: async () => ({
                  data: [
                    {
                      id: 'db-ex-1',
                      mycover_policy_id: 'mc-pol-existing',
                      customer_id: null,
                    },
                  ],
                  error: null,
                }),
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
            eq: async () => ({
              data: [
                {
                  id: 'cust-ada',
                  email: 'ada@example.com',
                  first_name: 'Ada',
                  last_name: 'Okafor',
                  phone: '08011112222',
                },
              ],
              error: null,
            }),
          }),
        };
      }),
    } as unknown as SupabaseClient;

    const summary = await syncLegacyMyCoverPolicies(supabase, 'merch-1');

    expect(summary).toEqual({
      fetched: 2,
      imported: 1,
      updated: 1,
      matchedCustomers: 1,
      unmatched: 0,
      totalAvailable: 2,
      truncated: false,
    });
    expect(insertedRows).toHaveLength(1);
    expect(insertedRows[0]).toMatchObject({
      order_id: null,
      customer_id: 'cust-ada',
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
              eq: () => ({ not: async () => ({ data: [], error: null }) }),
            }),
            insert: async (payload: unknown) => {
              insertedRows.push(payload);
              return { error: null };
            },
          };
        }
        return {
          select: () => ({
            eq: async () => ({
              data: [
                {
                  id: 'cust-ada',
                  email: 'ada@example.com',
                  first_name: 'Ada',
                  last_name: 'Okafor',
                  phone: '08011112222',
                },
              ],
              error: null,
            }),
          }),
        };
      }),
    } as unknown as SupabaseClient;

    const summary = await syncLegacyMyCoverPolicies(supabase, 'merch-1');
    expect(summary).toEqual({
      fetched: 1,
      imported: 1,
      updated: 0,
      matchedCustomers: 1,
      unmatched: 0,
      totalAvailable: 1,
      truncated: false,
    });
    expect(insertedRows[0]).toMatchObject({
      customer_id: 'cust-ada',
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
        return {
          select: () => ({
            eq: () => ({
              not: async () => ({ data: [], error: null }),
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
                not: async () => ({
                  data: [],
                  error: null,
                }),
              }),
            }),
            insert: async () => ({ error: null }),
          };
        }
        return {
          select: () => ({
            eq: async () => ({ data: [], error: null }),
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
});
