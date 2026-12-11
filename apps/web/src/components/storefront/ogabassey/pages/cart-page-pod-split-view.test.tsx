import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { CartItem } from '@/hooks/cart';
import {
  CartPagePodSplitView,
  CartRemovedOnlineNotice,
} from './cart-page-pod-split-view';
import type { CartPagePodSplitController } from './use-cart-page-pod-split';

vi.mock('@/hooks/use-currency', () => ({
  useCurrency: () => ({
    formatCurrencyAuto: (amount: number) => `₦${amount.toLocaleString()}`,
  }),
}));

describe('CartPagePodSplitView & CartRemovedOnlineNotice', () => {
  it('renders split groups, divider actions, and triggers scoped checkout callbacks', () => {
    const startCheckout = vi.fn();
    const handleRemoveOnlineItems = vi.fn();
    const podItem = {
      id: 'p1',
      cartItemId: 'c1',
      name: 'Tecno Phone',
      image: '/tecno.jpg',
    } as unknown as CartItem;
    const onlineItem = {
      id: 'p2',
      cartItemId: 'c2',
      name: 'iPhone 16',
      image: '/iphone.jpg',
    } as unknown as CartItem;

    const podSplit: CartPagePodSplitController = {
      isSplitPodCart: true,
      podItems: [podItem],
      prepaidItems: [onlineItem],
      podGroupTotal: 200000,
      prepaidGroupTotal: 500000,
      podGroupSummary: {
        eligible: true,
        reasonCode: null,
        subtotal: '200000.00',
        minimumProductSubtotal: null,
        maximumProductSubtotal: null,
        currency: 'NGN',
      },
      checkoutTargetUrl: '/checkout',
      removedOnlineItems: null,
      undoError: null,
      startCheckout,
      handleRemoveOnlineItems,
      handleUndoRemoveOnlineItems: vi.fn(),
    };

    const calls: Array<{ id: string; index: number; isFirstItem: boolean }> = [];
    render(
      <CartPagePodSplitView
        displayCartTotal={700000}
        podSplit={podSplit}
        renderCartLineItem={(item, index, isFirstItem) => {
          calls.push({ id: item.cartItemId, index, isFirstItem });
          return (
            <div key={item.cartItemId} data-first={String(isFirstItem)}>
              {item.name}
            </div>
          );
        }}
      />
    );

    expect(calls).toEqual([
      { id: 'c1', index: 0, isFirstItem: true },
      { id: 'c2', index: 0, isFirstItem: false },
    ]);

    expect(screen.getByText('Tecno Phone')).toBeInTheDocument();
    expect(screen.getByText('iPhone 16')).toBeInTheDocument();

    fireEvent.click(
      screen.getByRole('button', { name: /checkout pay on delivery/i })
    );
    expect(startCheckout).toHaveBeenCalledWith(expect.anything(), 'pod');

    fireEvent.click(screen.getByRole('button', { name: /prepay for all/i }));
    expect(startCheckout).toHaveBeenCalledWith(expect.anything(), 'all');

    fireEvent.click(
      screen.getByRole('button', { name: /remove online-only item/i })
    );
    expect(handleRemoveOnlineItems).toHaveBeenCalledTimes(1);
  });

  it('renders undo banner with optional alert and hides when count is zero', () => {
    const onUndo = vi.fn();
    const { rerender, container } = render(
      <CartRemovedOnlineNotice removedCount={0} undoError={null} onUndo={onUndo} />
    );
    expect(container.firstChild).toBeNull();

    rerender(
      <CartRemovedOnlineNotice
        removedCount={2}
        undoError="1 item could not be restored."
        onUndo={onUndo}
      />
    );
    expect(screen.getByText(/removed 2 online-only items/i)).toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent(
      '1 item could not be restored.'
    );
    expect(screen.getByRole('button', { name: /undo/i })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /undo/i }));
    expect(onUndo).toHaveBeenCalledTimes(1);
  });

  it('skips POD items without images and prioritizes the first prepaid item with a real image', () => {
    const podItem = {
      id: 'p1',
      cartItemId: 'c1',
      name: 'Placeholder POD',
      image: '',
    } as unknown as CartItem;
    const onlineNoImg = {
      id: 'p2',
      cartItemId: 'c2',
      name: 'Placeholder Online',
      image: ' ',
    } as unknown as CartItem;
    const onlineWithImg = {
      id: 'p3',
      cartItemId: 'c3',
      name: 'Real Online',
      image: '/real.jpg',
    } as unknown as CartItem;

    const podSplit: CartPagePodSplitController = {
      isSplitPodCart: true,
      podItems: [podItem],
      prepaidItems: [onlineNoImg, onlineWithImg],
      podGroupTotal: 200000,
      prepaidGroupTotal: 500000,
      podGroupSummary: {
        eligible: true,
        reasonCode: null,
        subtotal: '200000.00',
        minimumProductSubtotal: null,
        maximumProductSubtotal: null,
        currency: 'NGN',
      },
      checkoutTargetUrl: '/checkout',
      removedOnlineItems: null,
      undoError: null,
      startCheckout: vi.fn(),
      handleRemoveOnlineItems: vi.fn(),
      handleUndoRemoveOnlineItems: vi.fn(),
    };

    const calls: Array<{ id: string; index: number; isFirstItem: boolean }> = [];
    render(
      <CartPagePodSplitView
        displayCartTotal={700000}
        podSplit={podSplit}
        renderCartLineItem={(item, index, isFirstItem) => {
          calls.push({ id: item.cartItemId, index, isFirstItem });
          return <div key={item.cartItemId}>{item.name}</div>;
        }}
      />
    );

    expect(calls).toEqual([
      { id: 'c1', index: 0, isFirstItem: false },
      { id: 'c2', index: 0, isFirstItem: false },
      { id: 'c3', index: 1, isFirstItem: true },
    ]);
  });

  it('skips POD and prepaid items with explicit placeholder image paths', () => {
    const podPlaceholder = {
      id: 'p1',
      cartItemId: 'c1',
      name: 'POD Placeholder',
      image: '/placeholder.png',
    } as unknown as CartItem;
    const onlinePlaceholder = {
      id: 'p2',
      cartItemId: 'c2',
      name: 'Online Placeholder',
      image: '/placeholder.svg?v=1',
    } as unknown as CartItem;
    const onlineReal = {
      id: 'p3',
      cartItemId: 'c3',
      name: 'Online Real',
      image: '/real.jpg',
    } as unknown as CartItem;

    const podSplit: CartPagePodSplitController = {
      isSplitPodCart: true,
      podItems: [podPlaceholder],
      prepaidItems: [onlinePlaceholder, onlineReal],
      podGroupTotal: 200000,
      prepaidGroupTotal: 500000,
      podGroupSummary: {
        eligible: true,
        reasonCode: null,
        subtotal: '200000.00',
        minimumProductSubtotal: null,
        maximumProductSubtotal: null,
        currency: 'NGN',
      },
      checkoutTargetUrl: '/checkout',
      removedOnlineItems: null,
      undoError: null,
      startCheckout: vi.fn(),
      handleRemoveOnlineItems: vi.fn(),
      handleUndoRemoveOnlineItems: vi.fn(),
    };

    const calls: Array<{ id: string; index: number; isFirstItem: boolean }> = [];
    render(
      <CartPagePodSplitView
        displayCartTotal={700000}
        podSplit={podSplit}
        renderCartLineItem={(item, index, isFirstItem) => {
          calls.push({ id: item.cartItemId, index, isFirstItem });
          return <div key={item.cartItemId}>{item.name}</div>;
        }}
      />
    );

    expect(calls).toEqual([
      { id: 'c1', index: 0, isFirstItem: false },
      { id: 'c2', index: 0, isFirstItem: false },
      { id: 'c3', index: 1, isFirstItem: true },
    ]);
  });
});
