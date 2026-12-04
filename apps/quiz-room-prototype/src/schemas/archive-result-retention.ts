import { z } from 'zod';

export const archiveRetentionPublicationMapSchema = z.object({
  publishedEvents: z.record(z.string(), z.unknown()),
});

export const archiveRetentionMarkerSchema = z.object({
  eventStatus: z.enum(['completed', 'cancelled']),
  publicationVersion: z.string().regex(/^[0-9a-f]{64}$/),
  publishedAtMs: z.number().int().positive(),
});
