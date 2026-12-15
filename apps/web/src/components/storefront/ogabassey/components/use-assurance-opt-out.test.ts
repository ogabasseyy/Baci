import { act, renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { CartItem } from '@/hooks/cart';
import type { Product } from '@/lib/products';
import { useAssuranceOptOut } from './use-assurance-opt-out';

const assuredItem = {
  cartItemId: 'line-1',
  id: 'prod-1',
  name: 'iPhone 16 Pro',
  price: 1_500_000,
  quantity: 1,
  hasAssurance: true,
} as CartItem;

const plainItem = {
  cartItemId: 'line-2',
  id: 'prod-2',
  name: 'Pixel 9',
  price: 900_000,
  quantity: 1,
  hasAssurance: false,
} as CartItem;

describe('useAssuranceOptOut', () => {
  it('toggles unassured lines directly and opens modal before removing assurance', () => {
    const toggleAssurance = vi.fn();
    const addToCart = vi.fn();
    const cart = [assuredItem, plainItem];

    const { result } = renderHook(() =>
      useAssuranceOptOut({
        displayCart: cart,
        cart,
        merchantId: 'merch-1',
        toggleAssurance,
        addToCart,
      })
    );

    act(() => result.current.handleToggleAssurance('line-2'));
    expect(toggleAssurance).toHaveBeenCalledWith('line-2');
    expect(result.current.isOpen).toBe(false);

    act(() => result.current.handleToggleAssurance('line-1'));
    expect(result.current.isOpen).toBe(true);
    expect(result.current.modalProps.itemName).toBe('iPhone 16 Pro');
    expect(result.current.modalProps.existingCartProductIds).toEqual([
      'prod-1',
      'prod-2',
    ]);

    act(() => result.current.modalProps.onKeepAssurance());
    expect(result.current.isOpen).toBe(false);
    expect(toggleAssurance).toHaveBeenCalledTimes(1);

    act(() => result.current.handleToggleAssurance('line-1'));
    act(() => result.current.modalProps.onConfirmOptOut());
    expect(toggleAssurance).toHaveBeenLastCalledWith('line-1');
    expect(result.current.isOpen).toBe(false);

    const accessory = { id: 'acc-1', name: 'Case', price: 10_000 } as Product;
    act(() => result.current.modalProps.onAddAccessory(accessory));
    expect(addToCart).toHaveBeenCalledWith(accessory, 1);
  });
});
