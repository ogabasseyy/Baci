import { z } from 'zod';
import { pilotRunnerDaemonConfig } from './pilot-runner-daemon-config';

export const pilotVerifierDaemonConfig = z.strictObject({
  port: pilotRunnerDaemonConfig.shape.port,
  key: pilotRunnerDaemonConfig.shape.key,
  databaseUrl: z.string(),
  ownerId: z.uuid(),
  merchantId: z.uuid(),
  enrollmentId: z.uuid().optional(),
  selfService: z.boolean().optional(),
  supabase: z.strictObject({ url: z.string(), anonKey: z.string() }),
  runner: z.strictObject({
    endpoint: z.string(),
    key: pilotRunnerDaemonConfig.shape.key,
    toolchainDigest: pilotRunnerDaemonConfig.shape.toolchainDigest,
  }),
  rootDomain: z.string().regex(/^mybaci\.store$/),
  previewOrigin: z.string(),
  executionOrigin: z.string(),
});
