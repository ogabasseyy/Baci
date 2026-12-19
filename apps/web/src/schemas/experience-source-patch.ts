import { z } from 'zod';
import { experienceCapabilitySchema } from './experience-manifest';
import { experienceDigest, experienceSourcePath } from './experience-upload';
export const experienceSourcePatch = z.strictObject({
  addCapabilities: z
    .array(experienceCapabilitySchema)
    .min(1)
    .max(16)
    .optional(),
  baseDigest: experienceDigest,
  expectedVersion: z.number().int().min(0),
  files: z
    .array(z.strictObject({ path: experienceSourcePath, content: z.string() }))
    .min(1)
    .max(128),
  idempotencyKey: z.uuid(),
});
