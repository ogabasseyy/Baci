import { describe, expect, it } from 'vitest';
import { jumiaProductManualUpdateResponseSchema } from './product-manual-update-response';

const requestId = 'abc00000-0000-4000-8000-000000000001';

describe('manual Jumia update acknowledgement projection', () => {
  it.each([
    'queued',
    'submitting',
    'processing',
    'confirmed',
    'failed',
    'submission_unknown',
    'cancelled',
  ])('preserves the authoritative %s state without interpreting it', (status) => {
    expect(
      jumiaProductManualUpdateResponseSchema.parse({ requestId, status })
    ).toStrictEqual({ requestId, status });
  });

  it('exposes only request ID and status, even when given internal data', () => {
    expect(
      jumiaProductManualUpdateResponseSchema.parse({
        requestId,
        status: 'processing',
        feedId: 'internal receipt',
        idempotencyKey: 'secret action key',
        attemptToken: 'internal token',
        sourceDigest: 'internal digest',
        canonicalValue: 17,
        error: 'raw provider response',
        creationSettlement: 'created',
        cachedFeedStatus: 'COMPLETED',
      })
    ).toStrictEqual({ requestId, status: 'processing' });
  });

  it.each([
    null,
    [{ requestId, status: 'queued' }],
    { requestId },
    { status: 'queued' },
    { requestId: 'not-a-uuid', status: 'queued' },
    { requestId, status: null },
    { requestId, status: 'created' },
    { requestId, status: 'completed' },
    { requestId, status: 'submitted' },
    { requestId, status: 'synced' },
    { requestId, cachedFeedStatus: 'completed', approved: true },
  ])('fails closed on a missing, malformed, or observational status %j', (input) => {
    expect(
      jumiaProductManualUpdateResponseSchema.safeParse(input).success
    ).toBe(false);
  });
});
