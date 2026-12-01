import type { CartBridgeResult } from '@baci/shared/experience';
import { type EdgeAddInput, staleCartError } from './edge-cart-http';
import type { StoredEdgeCartSession } from './edge-cart-storage';

export type PendingCartMutation =
  | {
      kind: 'create';
      operationId: string;
      bootstrapToken: string;
      input: EdgeAddInput;
    }
  | {
      kind: 'command';
      operationId: string;
      cartId: string | null;
      sessionToken: string;
      expectedVersion: number;
      command: Record<string, unknown>;
    };

export async function reconcilePendingCartMutation(deps: {
  operationId: string;
  pending: PendingCartMutation | null;
  stored: StoredEdgeCartSession | null;
  clearPending: () => void;
  replayCreate: (
    input: EdgeAddInput,
    operationId: string
  ) => Promise<CartBridgeResult>;
  replayCommand: (
    command: Record<string, unknown>,
    operationId: string,
    expectedVersion: number
  ) => Promise<CartBridgeResult>;
}): Promise<CartBridgeResult> {
  const { operationId, pending, stored } = deps;
  if (pending?.operationId !== operationId) {
    return { status: 'indeterminate', operationId };
  }
  if (pending.kind === 'create') {
    if (
      stored?.scope !== 'bootstrap' ||
      stored.token !== pending.bootstrapToken
    ) {
      deps.clearPending();
      return staleCartError('Originating bootstrap session was replaced');
    }
    return await deps.replayCreate(pending.input, operationId);
  }
  const sameCart =
    stored?.scope === 'session' &&
    (pending.cartId !== null
      ? stored.cartId === pending.cartId
      : stored.token === pending.sessionToken);
  if (!sameCart) {
    deps.clearPending();
    return staleCartError('Originating cart session was replaced');
  }
  return await deps.replayCommand(
    pending.command,
    operationId,
    pending.expectedVersion
  );
}
