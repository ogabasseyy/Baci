import type {
  BridgeResult,
  CartBridgeResult,
  PublicCart,
} from '@baci/shared/experience';
import {
  buildCartLineItem,
  type EdgeAddInput,
  type EdgeCartJsonResponse,
  staleCartError,
} from './edge-cart-http';
import type { StorageLike, StoredEdgeCartSession } from './edge-cart-storage';

export function isIndeterminateMutationFailure(
  res: Extract<EdgeCartJsonResponse, { ok: false }>
): boolean {
  return (
    res.timedOut ||
    res.status === 0 ||
    res.status >= 500 ||
    (res.status >= 200 && res.status < 300)
  );
}

export function buildAddCommand(input: EdgeAddInput) {
  return {
    type: 'add',
    item: buildCartLineItem(input),
    quantity: input.quantity,
  };
}

export function defaultBrowserNavigate(url: string): void {
  if (typeof window !== 'undefined') window.location?.assign(url);
}

export interface EdgeCartClientOptions {
  merchantSlug: string;
  apiOrigin?: string;
  rootDomain?: string;
  defaultCurrency?: string;
  timeoutMs?: number;
  storage?: StorageLike;
  fetchImpl?: typeof fetch;
  now?: () => number;
  navigate?: (trustedHandoffUrl: string) => void;
}

export interface EdgeCartClient {
  readPublic(): Promise<BridgeResult<PublicCart>>;
  reconcile(operationId: string): Promise<CartBridgeResult>;
  add(input: EdgeAddInput): Promise<CartBridgeResult>;
  remove(lineId: string): Promise<CartBridgeResult>;
  setQuantity(lineId: string, quantity: number): Promise<CartBridgeResult>;
  prepareCheckout(): Promise<BridgeResult<{ ready: boolean }>>;
  openCheckout(): Promise<
    BridgeResult<{ presented: boolean; continueUrl: string; handoffId: string }>
  >;
}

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
