import type { SupabaseClient } from '@supabase/supabase-js';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { InsuranceActivationError } from './insurance-activation-prep';

const mockCreateMyCoverClient = vi.fn();
const mockAssertProofReady = vi.fn();
const mockResolveExisting = vi.fn();

vi.mock('@/lib/mycover', () => ({
  createMyCoverClient: () => mockCreateMyCoverClient(),
}));

vi.mock('./insurance-activation-provider', () => ({
  assertActivationServerProofReady: (...args: unknown[]) =>
    mockAssertProofReady(...args),
  resolveExistingActivationClaim: (...args: unknown[]) =>
    mockResolveExisting(...args),
}));

import { reconcileCustomerInsurancePolicy } from './insurance-activation-recovery';

function makeSupabase(row: unknown, error: unknown = null) {
  return {
    from: vi.fn(() => ({
      select: () => ({
        eq: () => ({
          maybeSingle: vi.fn().mockResolvedValue({ data: row, error }),
        }),
      }),
    })),
  } as unknown as SupabaseClient;
}

describe('reconcileCustomerInsurancePolicy', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockAssertProofReady.mockResolvedValue(undefined);
  });

  it('throws 404 when the RLS query finds no matching policy', async () => {
    await expect(
      reconcileCustomerInsurancePolicy({
        supabase: makeSupabase(null),
        policyId: 'pol-missing',
      })
    ).rejects.toMatchObject({
      status: 404,
      code: 'POLICY_NOT_FOUND',
    } satisfies Partial<InsuranceActivationError>);
  });

  it('returns existing state without polling MyCover when no reconcile is needed', async () => {
    const res = await reconcileCustomerInsurancePolicy({
      supabase: makeSupabase({
        id: 'pol-1',
        status: 'active',
        source: 'customer_activation',
        mycover_reference_id: 'baci-act-1',
        mycover_request_id: 'req-1',
        mycover_policy_id: 'mc-pol-1',
        mycover_policy_number: 'MC-101',
        inspection_link: null,
        claim_link: 'https://claim.mycover.ai/1',
        activation_failure_reason: null,
      }),
      policyId: 'pol-1',
    });

    expect(mockCreateMyCoverClient).not.toHaveBeenCalled();
    expect(mockResolveExisting).not.toHaveBeenCalled();
    expect(res).toEqual({
      policyId: 'pol-1',
      status: 'active',
      policyNumber: 'MC-101',
      inspectionLink: null,
      claimLink: 'https://claim.mycover.ai/1',
      failureReason: null,
      alreadyExisted: true,
    });
  });

  it('verifies proof readiness and reconciles processing customer activation claims', async () => {
    const myCoverClient = { getRequestStatus: vi.fn() };
    mockCreateMyCoverClient.mockReturnValue(myCoverClient);
    mockResolveExisting.mockResolvedValue({
      policyId: 'pol-proc',
      status: 'active',
      policyNumber: 'MC-NEW-9',
      inspectionLink: 'https://inspect.mycover.ai/9',
      claimLink: null,
      alreadyExisted: true,
    });

    const supabase = makeSupabase({
      id: 'pol-proc',
      status: 'processing',
      source: 'customer_activation',
      mycover_reference_id: 'baci-act-ord-item',
      mycover_request_id: 'req-proc-9',
      mycover_policy_id: null,
      mycover_policy_number: null,
      inspection_link: null,
      claim_link: null,
      activation_failure_reason: null,
    });

    const res = await reconcileCustomerInsurancePolicy({
      supabase,
      policyId: 'pol-proc',
    });

    expect(mockAssertProofReady).toHaveBeenCalledWith(
      supabase,
      'baci-act-ord-item'
    );
    expect(mockResolveExisting).toHaveBeenCalledWith(
      supabase,
      myCoverClient,
      expect.objectContaining({
        policy_id: 'pol-proc',
        status: 'processing',
        mycover_request_id: 'req-proc-9',
      }),
      [0]
    );
    expect(res).toMatchObject({
      policyId: 'pol-proc',
      status: 'active',
      policyNumber: 'MC-NEW-9',
    });
  });
});
