import { z } from 'zod';
import { verifierDigest } from './verifier-digest';

export const captureRecordBinding = z.object({
  id: z.uuid(),
  merchantId: z.uuid(),
  buildId: z.uuid(),
  buildDigest: verifierDigest,
  keyDigest: verifierDigest,
  evidenceDigest: verifierDigest,
});
