import { z } from 'zod';
import { experienceRunnerInstallationPin } from './experience-runner-installation';

const key = z
  .string()
  .regex(/^[A-Za-z0-9_-]{43}$/)
  .refine(
    (value) => Buffer.from(value, 'base64url').toString('base64url') === value
  )
  .transform((value) => Buffer.from(value, 'base64url'));
const digest = z.string().regex(/^[a-f0-9]{64}$/);
const port = z.number().int().min(1).max(65535);

export const pilotRunnerPin = experienceRunnerInstallationPin.extend({
  gvisorBinDigest: digest.optional(),
});

export const pilotRunnerDaemonConfig = z.strictObject({
  port,
  key,
  toolchainDigest: digest,
  pinFile: z.string(),
});

export const pilotVerifierDaemonConfig = z.strictObject({
  port,
  key,
  databaseUrl: z.string(),
  ownerId: z.uuid(),
  merchantId: z.uuid(),
  enrollmentId: z.uuid().optional(),
  supabase: z.strictObject({ url: z.string(), anonKey: z.string() }),
  runner: z.strictObject({
    endpoint: z.string(),
    key,
    toolchainDigest: digest,
  }),
  rootDomain: z.string().regex(/^mybaci\.store$/),
  previewOrigin: z.string(),
  executionOrigin: z.string(),
});
