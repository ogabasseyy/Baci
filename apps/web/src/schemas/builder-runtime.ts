import { z } from 'zod';

const key = z
  .string()
  .regex(/^[A-Za-z0-9_-]{43}$/)
  .refine(
    (value) => Buffer.from(value, 'base64url').toString('base64url') === value
  )
  .transform((value) => Buffer.from(value, 'base64url'));
export const builderRuntimeSchema = z
  .strictObject({
    runner: z.strictObject({
      endpoint: z.url({ protocol: /^https$/ }),
      key,
      toolchainDigest: z.string().regex(/^[a-f0-9]{64}$/),
    }),
    buildKey: key,
    verifierKey: key,
    verifierPort: z.int().min(1).max(65535),
  })
  .refine(
    ({ runner, buildKey, verifierKey }) =>
      Buffer.isBuffer(buildKey) &&
      Buffer.isBuffer(verifierKey) &&
      Buffer.isBuffer(runner.key) &&
      !buildKey.equals(verifierKey) &&
      !runner.key.equals(buildKey) &&
      !runner.key.equals(verifierKey)
  );
