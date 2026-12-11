import { fireEvent, render, screen } from '@testing-library/react';
import { createRef } from 'react';
import { describe, expect, it, vi } from 'vitest';
import type { CartItem } from '@/hooks/cart';
import { CartSidebarBody } from './cart-sidebar-body';

vi.mock('next/link', () => ({
  default: ({
    children,
    href,
    onClick,
    className,
  }: {
    children: React.ReactNode;
    href: string;
    onClick?: () => void;
    className?: string;
  }) => (
    <a href={href} onClick={onClick} className={className}>
      {children}
    </a>
  ),
}));

vi.mock('./cart-sidebar-line-item', () => ({
  CartSidebarLineItem: ({
    item,
    onRemove,
  }: {
    item: CartItem;
    onRemove: (id: string) => void;
  }) => (
    <div>
      <span>{item.name}</span>
      <button type="button" onClick={() => onRemove(item.cartItemId)}>
        Remove {item.name}
      </button>
    </div>
  ),
}));

const sampleItem = {
  id: 'prod-1',
  cartItemId: 'line-1',
  name: 'iPhone 15',
  price: 1000,
  quantity: 1,
} as CartItem;

describe('CartSidebarBody', () => {
  it('renders empty state and closes on Start Shopping', () => {
    const onClose = vi.fn();
    render(
      <CartSidebarBody
        basePath="/ogabassey"
        cartHref="/ogabassey/cart"
        cartMerchantContextMatches={true}
        closeRef={createRef()}
        displayCart={[]}
        hasPriceNegotiation={false}
        merchantSlug="ogabassey"
        onClose={onClose}
        onNegotiate={vi.fn()}
        onRemove={vi.fn()}
        onToggleAssurance={vi.fn()}
        onUpdateQuantity={vi.fn()}
        podItemsCount={0}
        podMode="none"
        shippingInsuranceEnabled={false}
      />
    );

    expect(screen.getByText('Your cart is empty')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Start Shopping' }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('renders split POD banner, line items, and focuses closeRef on removal', () => {
    const onRemove = vi.fn();
    const closeBtn = document.createElement('button');
    document.body.appendChild(closeBtn);
    const focusSpy = vi.spyOn(closeBtn, 'focus');
    const closeRef = { current: closeBtn };

    render(
      <CartSidebarBody
        basePath="/ogabassey"
        cartHref="/ogabassey/cart"
        cartMerchantContextMatches={true}
        closeRef={closeRef}
        displayCart={[sampleItem]}
        hasPriceNegotiation={true}
        merchantSlug="ogabassey"
        onClose={vi.fn()}
        onNegotiate={vi.fn()}
        onRemove={onRemove}
        onToggleAssurance={vi.fn()}
        onUpdateQuantity={vi.fn()}
        podItemsCount={1}
        podMode="split"
        shippingInsuranceEnabled={true}
      />
    );

    expect(
      screen.getByText('1 item qualifies for Pay on Delivery')
    ).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Split in Cart' })).toHaveAttribute(
      'href',
      '/ogabassey/cart'
    );
    fireEvent.click(screen.getByRole('button', { name: 'Remove iPhone 15' }));
    expect(focusSpy).toHaveBeenCalledTimes(1);
    expect(onRemove).toHaveBeenCalledWith('line-1');
    closeBtn.remove();
  });
});
