import { z } from 'zod';
import { verifierDigest } from './verifier-digest';

export const verifierReceipt = z.strictObject({
  merchantId: z.uuid(),
  jobId: z.uuid(),
  attemptNonce: z.uuid(),
  buildDigest: verifierDigest,
  receiptDigest: verifierDigest,
  hostOrigin: z.string().max(1000),
  workerBuildDigest: verifierDigest,
});
