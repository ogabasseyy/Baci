import { z } from 'zod';
import { verifierDigest } from './verifier-digest';

export const captureResult = z.strictObject({
  evidenceId: z.uuid(),
  buildId: z.uuid(),
  buildDigest: verifierDigest,
  previewUrl: z.string().max(2000),
});
