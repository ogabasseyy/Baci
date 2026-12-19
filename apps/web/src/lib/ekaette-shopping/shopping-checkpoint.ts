import 'server-only';
import { createHash, randomUUID } from 'node:crypto';
import { z } from 'zod';
import { withTimeout } from '@/app/api/chat/route-helpers';
import { getRedis } from '@/lib/redis';
import {
  checkpointSchema,
  type ShoppingState,
  shoppingStateSchema,
} from '@/schemas/ekaette-shopping-state';
import { type Advice, advice } from './shopping-advice';

const pendingReceipts = new WeakSet<ShoppingState>();
export function hasPendingReceipt(state?: ShoppingState) {
  return !!state?.coaching?.missingDecisionInput && pendingReceipts.has(state);
}
// The receipt binds a typed slot to the actual reply delivered by Baci.
// It is server-only. No message or merchant-provided wording is stored.
function receipt(prompt: string) {
  return createHash('sha256').update(prompt.trim()).digest('hex');
}
// Immutable snapshots: a slow request cannot overwrite a later selection.
// Only the checkpoint delivered with the chosen reply advances the conversation.
export function shoppingCheckpoint(
  merchantId: string,
  conversationId?: number
) {
  const key = (token: string) =>
    `ekaette:v1:${merchantId}:${conversationId === undefined ? 'storefront' : `chatwoot:${conversationId}`}:${token}`;
  const schema = shoppingStateSchema.omit({ checkpoint: true });
  const snapshot = schema.extend({
    promptReceipt: z.string().length(64).optional(),
  });
  return {
    async read(token?: string, prompt?: string) {
      if (!token || !checkpointSchema.safeParse(token).success) return;
      try {
        const redis = getRedis();
        if (!redis) return;
        const data = await withTimeout(
          redis.get(key(token)),
          450,
          'Shopping memory unavailable'
        );
        const parsed = snapshot.safeParse(data).data;
        if (!parsed) return;
        const { promptReceipt, ...state } = parsed;
        if (
          state.coaching?.missingDecisionInput &&
          (!promptReceipt ||
            (prompt !== undefined && receipt(prompt) !== promptReceipt))
        ) {
          delete state.coaching.missingDecisionInput;
        }
        if (state.coaching?.missingDecisionInput) pendingReceipts.add(state);
        return state;
      } catch {
        return undefined;
      }
    },
    async write(state: ShoppingState, prompt?: string) {
      try {
        const redis = getRedis();
        const data = schema.safeParse(state);
        if (!redis || !data.success) return;
        const token = `ek1.${randomUUID()}`;
        const ok = await withTimeout(
          redis.set(
            key(token),
            prompt
              ? { ...data.data, promptReceipt: receipt(prompt) }
              : data.data,
            { nx: true, ex: 1800 }
          ),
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

// Bind a server transition to the store, purpose and exact preceding
// exchange. Redis sees only a digest, never the buyer's original message.
export function turnReceipt(merchantId: string, purpose: 'service' | 'lookup') {
  const key = (token: string) =>
    `ekaette:turn:v1:${purpose}:${merchantId}:${token}`;
  async function read(token: string | null, notice: string) {
    if (!token || !checkpointSchema.safeParse(token).success) return;
    try {
      const redis = getRedis();
      if (!redis) return;
      const data = await withTimeout(
        redis.get(key(token)),
        450,
        'Service receipt unavailable'
      );
      return z
        .strictObject({
          completed: z.literal(receipt(notice)),
          productId: z.guid().optional(),
          variantId: z.guid().optional(),
          objective: advice.optional(),
        })
        .safeParse(data).data;
    } catch {
      return;
    }
  }
  return {
    async issue(
      notice: string,
      productId?: string,
      objective?: Advice,
      variantId?: string
    ) {
      try {
        const redis = getRedis();
        if (!redis) return;
        const token = `ek1.${randomUUID()}`;
        const saved = await withTimeout(
          redis.set(
            key(token),
            {
              completed: receipt(notice),
              ...(productId
                ? { productId, ...(variantId ? { variantId } : {}) }
                : {}),
              ...(objective ? { objective } : {}),
            },
            { nx: true, ex: 1800 }
          ),
          450,
          'Service receipt unavailable'
        );
        return saved === 'OK' ? token : undefined;
      } catch {
        return;
      }
    },
    read,
    async verifies(token: string | null, notice: string) {
      return !!(await read(token, notice));
    },
  };
}
