// @vitest-environment node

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

describe('insurance-legacy-sync status, expiry & inspection updates', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetMyCoverAuthorizedMerchantId.mockReturnValue(undefined);
    mockCreateMyCoverClient.mockReturnValue({
      listPolicies: mockListPolicies,
    });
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
    const supabase = makeLegacySyncSupabaseMock({
      customers: [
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
      ],
      insertedRows,
    });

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
    const supabase = makeLegacySyncSupabaseMock({
      existingPolicies: existingRows,
      updatedRows,
    });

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

    const supabase = makeLegacySyncSupabaseMock({
      existingPolicies: [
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
      ],
      updatedRows,
    });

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
