import { createClient } from '@supabase/supabase-js';
import { expect, it, vi } from 'vitest';
import type { VerifierReceipt } from './local-build-supervisor-types';
import { recordBuildReceipt } from './record-build-receipt';

const context = {
  merchantId: 'synthetic-merchant',
  actorUserId: 'synthetic-owner',
  supabase: createClient('https://fixture.example.invalid', 'fixture-key'),
};
const job = { id: 'synthetic-job', attempt_nonce: 'synthetic-attempt' };
const receipt = {
  buildDigest: 'a'.repeat(64),
  receiptDigest: 'b'.repeat(64),
  hostOrigin: 'https://builder-mcp.usebaci.com',
};

it.each([
  undefined,
  'c'.repeat(64),
])('records evidence with the trusted job and merchant and optional Worker digest %s', async (workerBuildDigest) => {
  const recordVerifiedEvidence = vi.fn(async (_receipt: VerifierReceipt) => {});
  await recordBuildReceipt(
    context,
    job,
    { recordVerifiedEvidence },
    {
      ...receipt,
      workerBuildDigest,
    }
  );
  expect(recordVerifiedEvidence).toHaveBeenCalledExactlyOnceWith(
    {
      ...receipt,
      merchantId: context.merchantId,
      jobId: job.id,
      attemptNonce: job.attempt_nonce,
      ...(workerBuildDigest === undefined ? {} : { workerBuildDigest }),
    },
    context
  );
  expect(
    Object.hasOwn(recordVerifiedEvidence.mock.calls[0][0], 'workerBuildDigest')
  ).toBe(workerBuildDigest !== undefined);
});

it('propagates receipt persistence failures to the supervisor', async () => {
  const error = Error('synthetic evidence write failure');
  await expect(
    recordBuildReceipt(
      context,
      job,
      {
        recordVerifiedEvidence: vi.fn().mockRejectedValue(error),
      },
      receipt
    )
  ).rejects.toBe(error);
});
