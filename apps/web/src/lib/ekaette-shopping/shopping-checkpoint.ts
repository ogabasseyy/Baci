import 'server-only';
import { randomUUID } from 'node:crypto';
import { withTimeout } from '@/app/api/chat/route-helpers';
import { getRedis } from '@/lib/redis';
import {
  checkpointSchema,
  type ShoppingState,
  shoppingStateSchema,
} from '@/schemas/ekaette-shopping-state';

// Immutable snapshots: a slow request cannot overwrite a later selection.
// Only the checkpoint delivered with the chosen reply advances the conversation.
export function shoppingCheckpoint(
  merchantId: string,
  conversationId?: number
) {
  const key = (token: string) =>
    `ekaette:v1:${merchantId}:${conversationId === undefined ? 'storefront' : `chatwoot:${conversationId}`}:${token}`;
  const schema = shoppingStateSchema.omit({ checkpoint: true });
  return {
    async read(token?: string) {
      if (!token || !checkpointSchema.safeParse(token).success) return;
      try {
        const redis = getRedis();
        if (!redis) return;
        const data = await withTimeout(
          redis.get(key(token)),
          450,
          'Shopping memory unavailable'
        );
        return schema.safeParse(data).data;
      } catch {
        return undefined;
      }
    },
    async write(state: ShoppingState) {
      try {
        const redis = getRedis();
        const data = schema.safeParse(state);
        if (!redis || !data.success) return;
        const token = `ek1.${randomUUID()}`;
        const ok = await withTimeout(
          redis.set(key(token), data.data, { nx: true, ex: 1800 }),
          450,
          'Shopping memory unavailable'
        );
        return ok === 'OK' ? token : undefined;
      } catch {
        return undefined;
      }
    },
  };
}
