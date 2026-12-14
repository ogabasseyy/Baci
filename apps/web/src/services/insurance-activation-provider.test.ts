// @vitest-environment node

import type { SupabaseClient } from '@supabase/supabase-js';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { MyCoverClient, MyCoverPolicy } from '@/lib/mycover';

const mockPreflightProof = vi.fn((..._args: unknown[]) => 'preflight-hmac');
const mockServerProof = vi.fn((..._args: unknown[]) => 'server-hmac');

vi.mock('@/lib/insurance/activation-server-proof', () => ({
  createInsuranceActivationPreflightProof: (...args: unknown[]) =>
    mockPreflightProof(...args),
  createInsuranceActivationServerProof: (...args: unknown[]) =>
    mockServerProof(...args),
}));

vi.mock('@/lib/logger', () => ({
  logger: { warn: vi.fn(), error: vi.fn(), info: vi.fn() },
}));

import {
  assertActivationServerProofReady,
  fetchPolicyLinks,
  finalizeCompletedActivation,
  finalizeCustomerActivationWithProof,
  pollRequestOnceOrTwice,
  resolveExistingActivationClaim,
} from './insurance-activation-provider';

describe('insurance-activation-provider', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('assertActivationServerProofReady succeeds on true and throws 503 otherwise', async () => {
    const okSupabase = {
      rpc: vi.fn(async () => ({ data: true, error: null })),
    } as unknown as SupabaseClient;
    await expect(
      assertActivationServerProofReady(okSupabase, 'ref-1')
    ).resolves.toBeUndefined();

    const failSupabase = {
      rpc: vi.fn(async () => ({ data: false, error: null })),
    } as unknown as SupabaseClient;
    await expect(
      assertActivationServerProofReady(failSupabase, 'ref-1')
    ).rejects.toMatchObject({
      code: 'ACTIVATION_PROOF_UNAVAILABLE',
      status: 503,
    });
  });

  it('polls MyCover request status across completed, failed, and processing states', async () => {
    const policy = { id: 'mc-1', policy_number: 'MCA-1' } as MyCoverPolicy;
    const myCover = {
      getRequestStatus: vi
        .fn()
        .mockResolvedValueOnce({ status: 'processing' })
        .mockResolvedValueOnce({ status: 'completed', policy }),
    } as unknown as NonNullable<MyCoverClient>;

    await expect(
      pollRequestOnceOrTwice(myCover, 'req-1', [0, 0])
    ).resolves.toEqual({ state: 'completed', policy });

    (
      myCover.getRequestStatus as ReturnType<typeof vi.fn>
    ).mockResolvedValueOnce({
      status: 'failed',
      failure_reason: 'Rejected',
    });
    await expect(
      pollRequestOnceOrTwice(myCover, 'req-1', [0])
    ).resolves.toEqual({ state: 'failed', reason: 'Rejected' });

    (
      myCover.getRequestStatus as ReturnType<typeof vi.fn>
    ).mockResolvedValueOnce({
      status: 'processing',
    });
    await expect(
      pollRequestOnceOrTwice(myCover, 'req-1', [0])
    ).resolves.toEqual({ state: 'processing' });
  });

  it('finalizes activation state and respects swallowError on RPC failures', async () => {
    const errorSupabase = {
      rpc: vi.fn(async () => ({ data: null, error: { message: 'rpc fail' } })),
    } as unknown as SupabaseClient;

    await expect(
      finalizeCustomerActivationWithProof(errorSupabase, {
        policyId: 'pol-1',
        status: 'active',
        referenceId: 'ref-1',
      })
    ).rejects.toMatchObject({ code: 'FINALIZE_FAILED', status: 500 });

    await expect(
      finalizeCustomerActivationWithProof(errorSupabase, {
        policyId: 'pol-1',
        status: 'failed',
        referenceId: 'ref-1',
        swallowError: true,
      })
    ).resolves.toEqual({ data: null, error: { message: 'rpc fail' } });
  });

  it('fetches policy links and resolves completed or existing claims', async () => {
    const supabase = {
      rpc: vi.fn(async () => ({ data: true, error: null })),
      from: vi.fn(() => ({
        select: () => ({
          eq: () => ({
            maybeSingle: async () => ({
              data: {
                mycover_policy_number: 'MCA-FINAL',
                inspection_link: 'https://inspect.mycover.ai/1',
                claim_link: 'https://claim.mycover.ai/1',
                activation_failure_reason: null,
              },
              error: null,
            }),
          }),
        }),
      })),
    } as unknown as SupabaseClient;

    await expect(fetchPolicyLinks(supabase, 'pol-1')).resolves.toMatchObject({
      mycover_policy_number: 'MCA-FINAL',
    });

    const completed = await finalizeCompletedActivation(
      supabase,
      'pol-1',
      'ref-1',
      {
        id: 'mc-1',
        policy_number: 'MCA-RAW',
        amount: '25000',
      } as MyCoverPolicy,
      'req-1',
      false
    );
    expect(completed.policyNumber).toBe('MCA-FINAL');
    expect(completed.status).toBe('active');

    const myCover = {
      getRequestStatus: vi.fn(),
    } as unknown as NonNullable<MyCoverClient>;
    const existing = await resolveExistingActivationClaim(supabase, myCover, {
      already_exists: true,
      policy_id: 'pol-1',
      status: 'active',
      mycover_reference_id: 'ref-1',
      mycover_request_id: null,
      inspection_link: null,
      claim_link: null,
    });
    expect(existing).toMatchObject({
      policyId: 'pol-1',
      status: 'active',
      alreadyExisted: true,
    });
  });

  it('polls to recover missing mycover_policy_id on webhook-activated rows without regressing active status', async () => {
    const rpc = vi.fn(async () => ({ data: true, error: null }));
    const supabase = {
      rpc,
      from: vi.fn(() => ({
        select: () => ({
          eq: () => ({
            maybeSingle: async () => ({
              data: {
                mycover_policy_number: 'MCA-ENRICHED',
                inspection_link: 'https://inspect.mycover.ai/2',
                claim_link: 'https://claim.mycover.ai/2',
                activation_failure_reason: null,
              },
              error: null,
            }),
          }),
        }),
      })),
    } as unknown as SupabaseClient;

    const policy = {
      id: 'mc-pol-enriched',
      policy_number: 'MCA-ENRICHED',
      amount: '25000',
    } as MyCoverPolicy;

    const myCover = {
      getRequestStatus: vi
        .fn()
        .mockResolvedValueOnce({ status: 'completed', policy })
        .mockResolvedValueOnce({
          status: 'failed',
          failure_reason: 'late err',
        }),
    } as unknown as NonNullable<MyCoverClient>;

    // 1. Active with mycover_policy_id missing -> polls and enriches
    const enriched = await resolveExistingActivationClaim(
      supabase,
      myCover,
      {
        already_exists: true,
        policy_id: 'pol-webhook-1',
        status: 'active',
        mycover_reference_id: 'ref-w-1',
        mycover_request_id: 'req-w-1',
        mycover_policy_id: null,
        inspection_link: null,
        claim_link: null,
      },
      [0]
    );
    expect(enriched).toMatchObject({
      policyId: 'pol-webhook-1',
      status: 'active',
      policyNumber: 'MCA-ENRICHED',
      alreadyExisted: true,
    });
    expect(rpc).toHaveBeenCalledWith(
      'finalize_customer_insurance_activation',
      expect.objectContaining({
        p_policy_id: 'pol-webhook-1',
        p_mycover_policy_id: 'mc-pol-enriched',
        p_status: 'active',
      })
    );

    // 2. Polling returns failed on already-active row missing policy id -> never regresses to failed
    rpc.mockClear();
    const stillActive = await resolveExistingActivationClaim(
      supabase,
      myCover,
      {
        already_exists: true,
        policy_id: 'pol-webhook-1',
        status: 'active',
        mycover_reference_id: 'ref-w-1',
        mycover_request_id: 'req-w-1',
        mycover_policy_id: null,
        inspection_link: null,
        claim_link: null,
      },
      [0]
    );
    expect(stillActive).toMatchObject({
      policyId: 'pol-webhook-1',
      status: 'active',
      alreadyExisted: true,
    });
    expect(rpc).not.toHaveBeenCalled();

    // 3. Active with mycover_policy_id already populated -> skips polling
    (myCover.getRequestStatus as ReturnType<typeof vi.fn>).mockClear();
    await resolveExistingActivationClaim(
      supabase,
      myCover,
      {
        already_exists: true,
        policy_id: 'pol-webhook-2',
        status: 'active',
        mycover_reference_id: 'ref-w-2',
        mycover_request_id: 'req-w-2',
        mycover_policy_id: 'mc-pol-present',
        inspection_link: null,
        claim_link: null,
      },
      [0]
    );
    expect(myCover.getRequestStatus).not.toHaveBeenCalled();
  });
});
