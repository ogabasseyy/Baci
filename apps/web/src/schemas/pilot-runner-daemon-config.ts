import { z } from 'zod';
import { pilotRunnerPin } from './pilot-runner-pin';

const key = z
  .string()
  .regex(/^[A-Za-z0-9_-]{43}$/)
  .refine(
    (value) => Buffer.from(value, 'base64url').toString('base64url') === value
  )
  .transform((value) => Buffer.from(value, 'base64url'));

export const pilotRunnerDaemonConfig = z.strictObject({
  port: z.number().int().min(1).max(65535),
  key,
  toolchainDigest: pilotRunnerPin.shape.toolchainDigest,
  pinFile: z.string(),
});
