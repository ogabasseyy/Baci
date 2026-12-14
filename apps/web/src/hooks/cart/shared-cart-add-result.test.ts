import { act, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { linkedHook } from './linked-hook.test-support';
import { setupCartActions } from './shared-cart-actions.test-support';
import { sendSharedCartCommand } from './shared-cart-client';
import {
  cartLine,
  product,
  snapshot,
} from './shared-cart-provisioning.test-support';

vi.mock('./shared-cart-client', () => ({
  bootstrapSharedCart: vi.fn(),
  createSharedCart: vi.fn(),
  fetchSharedCartProducts: vi.fn(),
  fetchSharedCartSnapshot: vi.fn(),
  sendSharedCartCommand: vi.fn(),
}));

describe('shared cart add results', () => {
  setupCartActions();

  it('checks verified SKUs before queueing even without a storefront wrapper', async () => {
    const { result } = await linkedHook();
    const sku = { variantId: 'yellow', verifiedVariant: true };
    const phone = product({ id: 'prod-9', manage_stock: true, stock: 1 });
    vi.mocked(sendSharedCartCommand).mockReturnValue(new Promise(() => {}));
    await act(async () => {
      const add = result.current.addToCart;
      expect(add(phone, 2, sku)).toBe(0);
      expect(add(phone, 1, { verifiedVariant: true })).toBe(0);
      expect(add(phone, 1, sku)).toBe(1);
      expect(add(phone, 1, sku)).toBe(0);
    });
    await waitFor(() => expect(sendSharedCartCommand).toHaveBeenCalledTimes(1));
  });

  it('sends one versioned command per action and reconciles the response', async () => {
    vi.mocked(sendSharedCartCommand).mockResolvedValue({
      ok: true,
      replayed: false,
      snapshot: snapshot({
        lines: [
          cartLine(),
          cartLine({
            id: 'line-9',
            item: { productId: 'prod-9' },
            lineTotalMinor: 20000,
            quantity: 2,
            unitPriceMinor: 10000,
          }),
        ],
        version: 4,
      }),
      warnings: [],
    });
    const { result } = await linkedHook();

    await act(async () => {
      expect(
        result.current.addToCart(product({ id: 'prod-9', price: 100 }), 2)
      ).toBe(2);
    });

    expect(vi.mocked(sendSharedCartCommand).mock.calls[0]?.[0]).toMatchObject({
      command: {
        item: { productId: 'prod-9' },
        quantity: 2,
        type: 'add',
      },
      expectedVersion: 3,
      operationId: expect.any(String),
    });
    await waitFor(() => expect(result.current.version).toBe(4));
    expect(result.current.cart).toHaveLength(2);
    expect(result.current.syncStatus).toBe('synced');
  });

  it('mirrors the legacy stock and variant guards before queueing', async () => {
    const { result } = await linkedHook();

    await act(async () => {
      expect(
        result.current.addToCart(product({ manage_stock: true, stock: 0 }), 1)
      ).toBe(0);
      result.current.addToCart(product({ id: 'prod-var' }), 1, {
        variantRequired: true,
      } as never);
    });

    expect(vi.mocked(sendSharedCartCommand)).not.toHaveBeenCalled();
    expect(result.current.cart.map((line) => line.id)).toEqual(['prod-1']);
  });
});
