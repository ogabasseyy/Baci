import { describe, expect, it, vi } from 'vitest';
import {
  type PendingCartMutation,
  reconcilePendingCartMutation,
} from './edge-cart-reconcile';

describe('reconcilePendingCartMutation', () => {
  it('refuses to replay a pending session command when another tab replaced the cart', async () => {
    const replayCommand = vi.fn();
    const clearPending = vi.fn();
    const pending: PendingCartMutation = {
      kind: 'command',
      operationId: 'op-1',
      cartId: 'cart-original',
      sessionToken: 'cp1.session.original',
      expectedVersion: 2,
      command: { type: 'remove', lineId: 'line-1' },
    };

    const res = await reconcilePendingCartMutation({
      operationId: 'op-1',
      pending,
      stored: {
        token: 'cp1.session.replacement',
        scope: 'session',
        cartId: 'cart-replacement',
        version: 2,
        currency: 'NGN',
        expiresAt: 9_999_999_999_999,
        updatedAt: 1_700_000_000_000,
      },
      clearPending,
      replayCreate: vi.fn(),
      replayCommand,
    });

    expect(res).toEqual({
      status: 'error',
      code: 'SNAPSHOT_STALE',
      message: 'Originating cart session was replaced',
    });
    expect(clearPending).toHaveBeenCalledTimes(1);
    expect(replayCommand).not.toHaveBeenCalled();
  });

  it('refuses to replay a pending create when bootstrap token was replaced or promoted in another tab', async () => {
    const replayCreate = vi.fn();
    const clearPending = vi.fn();
    const pending: PendingCartMutation = {
      kind: 'create',
      operationId: 'op-create-1',
      bootstrapToken: 'cp1.boot.1',
      input: { productId: 'prod-1', quantity: 1 },
    };

    const res = await reconcilePendingCartMutation({
      operationId: 'op-create-1',
      pending,
      stored: {
        token: 'cp1.session.other-tab',
        scope: 'session',
        cartId: 'cart-other-tab',
        version: 1,
        currency: 'NGN',
        expiresAt: 9_999_999_999_999,
        updatedAt: 1_700_000_000_000,
      },
      clearPending,
      replayCreate,
      replayCommand: vi.fn(),
    });

    expect(res).toEqual({
      status: 'error',
      code: 'SNAPSHOT_STALE',
      message: 'Originating bootstrap session was replaced',
    });
    expect(clearPending).toHaveBeenCalledTimes(1);
    expect(replayCreate).not.toHaveBeenCalled();
  });
});
