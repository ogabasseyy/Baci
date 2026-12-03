import { z } from 'zod';

const digest = z.string().regex(/^[a-f0-9]{64}$/);
export const verifierReceipt = z.strictObject({
  merchantId: z.uuid(),
  jobId: z.uuid(),
  attemptNonce: z.uuid(),
  buildDigest: digest,
  receiptDigest: digest,
  hostOrigin: z.string().max(1000),
  workerBuildDigest: digest,
});

export const captureSelection = z.strictObject({
  buildId: z.uuid(),
  routeId: z.string().min(1).max(240),
  idempotencyKey: z.uuid(),
});

export const captureResult = z.strictObject({
  evidenceId: z.uuid(),
  buildId: z.uuid(),
  buildDigest: digest,
  previewUrl: z.string().max(2000),
});

const envelope = {
  version: z.literal(1),
  nonce: digest,
  expiresAt: z.number().int().positive(),
  accessToken: z
    .string()
    .min(1)
    .max(8192)
    .regex(/^[A-Za-z0-9_.-]+$/),
  actorUserId: z.uuid(),
  connectionId: z.uuid(),
  grantVersion: z.number().int().positive(),
};

export const buildMessage = z.strictObject({
  ...envelope,
  ...verifierReceipt.shape,
});
export const captureMessage = z.strictObject({
  ...envelope,
  merchantId: z.uuid(),
  ...captureSelection.shape,
});

export const captureRecordBinding = z.object({
  id: z.uuid(),
  merchantId: z.uuid(),
  buildId: z.uuid(),
  buildDigest: digest,
  keyDigest: digest,
  evidenceDigest: digest,
});
