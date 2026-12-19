import { z } from 'zod';
import { experienceManifestSchema } from './experience-manifest';
import { experienceDigest } from './experience-upload';

export const experienceHeadSummary = z.object({
  artifact_id: z.uuid(),
  version: z.int().positive(),
  experience_artifacts: z.object({
    source_digest: experienceDigest,
    entry: experienceManifestSchema.shape.entry,
    capabilities: experienceManifestSchema.shape.capabilities.optional(),
    packages: experienceManifestSchema.shape.packages.optional(),
    routes: experienceManifestSchema.shape.routes,
  }),
});
export const latestDraftJob = z.object({
  id: z.uuid(),
  status: z.enum([
    'queued',
    'running',
    'verified',
    'finalized',
    'failed',
    'cancelled',
  ]),
});
export const draftBuildRef = z.object({ id: z.uuid() });
