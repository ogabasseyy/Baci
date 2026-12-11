import { z } from 'zod';
import { ARCHIVE_PAGE_SIZE } from '../room-archive-types';

export const archiveRootSchema = z
  .object({
    parts: z.int().positive(),
    count: z.int().positive(),
    lastHash: z.string().regex(/^[0-9a-f]{64}$/),
  })
  .refine(
    ({ parts, count }) => parts <= count && count <= parts * ARCHIVE_PAGE_SIZE
  );
