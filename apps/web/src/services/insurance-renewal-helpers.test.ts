// @vitest-environment node

import type { SupabaseClient } from '@supabase/supabase-js';
import { describe, expect, it, vi } from 'vitest';
import { MyCoverError } from '@/lib/mycover';
import {
  InsuranceRenewalError,
  isDefinitiveProviderRejection,
  markPendingRenewalFailed,
  type RenewalPolicyRow,
  reconcilePendingRenewalRace,
  replayStoredRenewal,
} from './insurance-renewal-helpers';

function makeBasePolicy(
  overrides: Partial<RenewalPolicyRow> = {}
): RenewalPolicyRow {
  return {
    id: 'pol-1',
    merchant_id: 'merch-1',
    mycover_policy_id: 'mc-pol-1',
    mycover_product_id: 'prod-1',
    mycover_policy_number: 'MCA-1',
    mycover_request_id: null,
    status: 'active',
    policy_expiry_date: '2027-12-30T00:00:00Z',
    certificate_url: 'https://mycover.ai/cert.pdf',
    coverage_amount: 500_000,
    premium_amount: 25_000,
    last_renewal_idempotency_key: 'key-1',
    last_renewal_status: 'completed',
    last_renewal_request_id: null,
    ...overrides,
  };
}

describe('insurance-renewal-helpers', () => {
  it('distinguishes definitive 4xx rejections from transient/ambiguous errors', () => {
    expect(
      isDefinitiveProviderRejection(new MyCoverError('Bad request', 400))
    ).toBe(true);
    expect(
      isDefinitiveProviderRejection(
        new MyCoverError('Insufficient wallet', 402)
      )
    ).toBe(true);
    expect(
      isDefinitiveProviderRejection(new MyCoverError('Unprocessable', 422))
    ).toBe(true);

    expect(
      isDefinitiveProviderRejection(new MyCoverError('Timeout', 408))
    ).toBe(false);
    expect(
      isDefinitiveProviderRejection(new MyCoverError('Rate limited', 429))
    ).toBe(false);
    expect(
      isDefinitiveProviderRejection(new MyCoverError('Gateway error', 502))
    ).toBe(false);
    expect(isDefinitiveProviderRejection(new Error('socket hang up'))).toBe(
      false
    );
  });

  it('replays completed, pending, recoverable in-flight, and failed states accurately', () => {
    expect(replayStoredRenewal(makeBasePolicy())).toEqual({
      success: true,
      pending: false,
      policyId: 'pol-1',
      newExpiryDate: '2027-12-30T00:00:00Z',
      certificateUrl: 'https://mycover.ai/cert.pdf',
    });

    expect(
      replayStoredRenewal(
        makeBasePolicy({
          last_renewal_status: 'pending',
          last_renewal_request_id: 'req-99',
        })
      )
    ).toEqual({
      success: true,
      pending: true,
      policyId: 'pol-1',
      requestId: 'req-99',
    });

    expect(
      replayStoredRenewal(
        makeBasePolicy({
          last_renewal_status: 'pending',
          last_renewal_request_id: null,
        })
      )
    ).toBeNull();

    expect(() =>
      replayStoredRenewal(makeBasePolicy({ last_renewal_status: 'failed' }))
    ).toThrowError(InsuranceRenewalError);
  });

  it('throws InsuranceRenewalError when markPendingRenewalFailed hits a Supabase error', async () => {
    const chain = {
      eq: vi.fn(() => chain),
    };
    let eqCalls = 0;
    const supabaseOk = {
      from: vi.fn(() => ({
        update: vi.fn(() => ({
          eq: vi.fn(() => ({
            eq: vi.fn(() => ({
              eq: vi.fn(() => ({
                eq: vi.fn(async () => ({ error: null })),
              })),
            })),
          })),
        })),
      })),
    } as unknown as SupabaseClient;

    await expect(
      markPendingRenewalFailed(supabaseOk, 'pol-1', 'merch-1', 'key-1')
    ).resolves.toBeUndefined();

    const supabaseErr = {
      from: vi.fn(() => ({
        update: vi.fn(() => {
          const inner = {
            eq: vi.fn(() => {
              eqCalls += 1;
              return eqCalls === 4
                ? Promise.resolve({ error: { message: 'rls failure' } })
                : inner;
            }),
          };
          return inner;
        }),
      })),
    } as unknown as SupabaseClient;

    await expect(
      markPendingRenewalFailed(supabaseErr, 'pol-1', 'merch-1', 'key-1')
    ).rejects.toMatchObject({
      status: 500,
      message: 'Failed to record rejected renewal state: rls failure',
    });
  });

  it('reconciles completed/failed/pending rows and throws on select errors', async () => {
    const makeSelectDb = (result: { data: unknown; error: unknown }) =>
      ({
        from: vi.fn(() => ({
          select: () => ({
            eq: () => ({
              eq: () => ({
                maybeSingle: () => Promise.resolve(result),
              }),
            }),
          }),
        })),
      }) as unknown as SupabaseClient;

    await expect(
      reconcilePendingRenewalRace(
        makeSelectDb({
          data: {
            policy_expiry_date: '2027-12-30T00:00:00Z',
            certificate_url: 'https://mycover.ai/cert.pdf',
            last_renewal_status: 'completed',
            last_renewal_request_id: null,
          },
          error: null,
        }),
        'pol-1',
        'merch-1',
        'req-1'
      )
    ).resolves.toEqual({
      success: true,
      pending: false,
      policyId: 'pol-1',
      newExpiryDate: '2027-12-30T00:00:00Z',
      certificateUrl: 'https://mycover.ai/cert.pdf',
    });

    await expect(
      reconcilePendingRenewalRace(
        makeSelectDb({
          data: { last_renewal_status: 'failed' },
          error: null,
        }),
        'pol-1',
        'merch-1',
        'req-1'
      )
    ).rejects.toMatchObject({ status: 502 });

    await expect(
      reconcilePendingRenewalRace(
        makeSelectDb({ data: null, error: null }),
        'pol-1',
        'merch-1',
        'req-1'
      )
    ).resolves.toEqual({
      success: true,
      pending: true,
      policyId: 'pol-1',
      requestId: 'req-1',
    });

    await expect(
      reconcilePendingRenewalRace(
        makeSelectDb({ data: null, error: { message: 'query failed' } }),
        'pol-1',
        'merch-1',
        'req-1'
      )
    ).rejects.toMatchObject({ status: 500, message: 'query failed' });
  });
});
