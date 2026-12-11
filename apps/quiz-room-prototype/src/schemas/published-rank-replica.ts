import { z } from 'zod';

const key = z.string().min(1).max(256);
const version = z.int().positive();

export const rankReplicaRenewSchema = z.object({ eventId: key });
export const rankReplicaStageSchema = rankReplicaRenewSchema.extend({
  key,
  version,
  payload: z.string(),
});

export const rankReplicaQuerySchema = z.discriminatedUnion('latest', [
  rankReplicaRenewSchema.extend({
    latest: z.literal(true),
    key: z.literal('manifest'),
  }),
  rankReplicaRenewSchema.extend({ latest: z.literal(false), key, version }),
]);
