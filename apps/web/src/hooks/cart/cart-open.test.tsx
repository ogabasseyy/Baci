import { act, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { createCommittedSnapshotStore } from '@/lib/committed-snapshot-store';
import { CartContext, useCartOpen } from './cart-context';
import type { CartContextType } from './cart-types';

it('reads drawer visibility directly from a legacy provider', () => {
  function Observer() {
    return <output>{useCartOpen() ? 'open' : 'closed'}</output>;
  }
  const tree = (isCartOpen: boolean) => (
    <CartContext.Provider value={{ isCartOpen } as CartContextType}>
      <Observer />
    </CartContext.Provider>
  );
  const view = render(tree(false));
  expect(screen.getByText('closed')).toBeInTheDocument();
  view.rerender(tree(true));
  expect(screen.getByText('open')).toBeInTheDocument();
});

it('only redraws drawer observers when open state changes', () => {
  const snapshot = { isCartOpen: false, totalItems: 0 } as CartContextType;
  const store = createCommittedSnapshotStore(snapshot);
  const rendered = vi.fn();
  function Observer() {
    const open = useCartOpen();
    rendered(open);
    return <output>{open ? 'open' : 'closed'}</output>;
  }
  render(
    <CartContext.Provider value={store}>
      <Observer />
    </CartContext.Provider>
  );
  rendered.mockClear();
  act(() => store.publish({ ...snapshot, totalItems: 2 }));
  expect(rendered).not.toHaveBeenCalled();
  act(() => store.publish({ ...snapshot, isCartOpen: true }));
  expect(screen.getByText('open')).toBeInTheDocument();
});
