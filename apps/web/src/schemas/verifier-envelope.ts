import { z } from 'zod';
import { verifierDigest } from './verifier-digest';

export const verifierEnvelope = {
  version: z.literal(1),
  nonce: verifierDigest,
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
