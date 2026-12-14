import { act, renderHook } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { useConfirmedChatAdd } from './use-confirmed-chat-add';
it('does not treat failed sync or another SKU as a confirmed add', () => {
  const open = vi.fn(),
    notice = vi.fn();
  const { result, rerender } = renderHook(
    ({ syncStatus }: { syncStatus: 'pending' | 'error' | 'synced' }) =>
      useConfirmedChatAdd(
        { cart: [], syncStatus, setIsCartOpen: open },
        notice
      ),
    {
      initialProps: { syncStatus: 'pending' as 'pending' | 'error' | 'synced' },
    }
  );
  act(() => result.current.track('item', 'sku'));
  expect(result.current.saving).toBe(true);
  rerender({ syncStatus: 'error' });
  expect(open).not.toHaveBeenCalled();
  expect(notice).toHaveBeenCalled();
  expect(result.current.saving).toBe(false);
});
it('uses this tab’s quantity before a possibly failed sibling edit', () => {
  const open = vi.fn(),
    notice = vi.fn();
  const line = (quantity: number) =>
    ({
      id: 'item',
      variantId: 'sku',
      quantity,
    }) as import('@/hooks/cart/cart-types').CartItem;
  const { result, rerender } = renderHook(
    (synced: boolean) => {
      const snapshot = {
        cart: [line(synced ? 2 : 3)],
        ownCart: [line(synced ? 2 : 1)],
        syncStatus: synced ? ('synced' as const) : ('pending' as const),
        setIsCartOpen: open,
      };
      return useConfirmedChatAdd(snapshot, notice);
    },
    { initialProps: false }
  );
  act(() => result.current.track('item', 'sku'));
  rerender(true);
  expect(open).toHaveBeenCalledWith(true);
  expect(notice).not.toHaveBeenCalled();
});
it.each(['synced','error'] as const)('waits through an old %s snapshot before admission', (initial) => {
  const open = vi.fn(),
    notice = vi.fn();
  const cart: import('@/hooks/cart/cart-types').CartItem[] = [];
  const { result, rerender } = renderHook(
    ({ status }: { status: 'synced' | 'pending' | 'error' }) =>
      useConfirmedChatAdd(
        { cart, syncStatus: status, setIsCartOpen: open },
        notice
      ),
    { initialProps: { status: initial as 'synced' | 'pending' | 'error' } }
  );
  act(() => result.current.track('item', 'sku'));
  expect(result.current.saving).toBe(true);
  rerender({ status: 'pending' });
  expect(notice).not.toHaveBeenCalled();
  cart.push({
    id: 'item',
    variantId: 'sku',
    quantity: 1,
  } as import('@/hooks/cart/cart-types').CartItem);
  rerender({ status: 'synced' });
  expect(open).toHaveBeenCalledWith(true);
});
it('accepts its own receipt while other queued edits are pending',()=>{
 const open=vi.fn(), notice=vi.fn();
 const {result}=renderHook(()=>useConfirmedChatAdd({cart:[],syncStatus:'pending',setIsCartOpen:open},notice));
 const first=result.current;
 act(()=>first.track('item','sku'));
 act(()=>first.confirm());
 expect(open).toHaveBeenCalledOnce();
 const next=result.current;
 act(()=>next.track('item','sku'));
 act(()=>first.confirm());
 expect(result.current.saving).toBe(true);
 expect(open).toHaveBeenCalledOnce();
 act(()=>next.confirm());
 expect(open).toHaveBeenCalledTimes(2);
});
