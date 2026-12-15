import { fireEvent, render, screen } from '@testing-library/react';
import type React from 'react';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/routes', () => ({
  asRoute: (path: string) => path,
}));

vi.mock('next/link', () => ({
  default: ({
    children,
    href,
    ...rest
  }: { children: React.ReactNode; href: string } & Record<string, unknown>) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

vi.mock('@/components/storefront/cdn-format-image', () => ({
  CdnFormatImage: (props: Record<string, unknown>) => {
    const { fill: _fill, preload: _preload, ...rest } = props;
    return <img {...rest} alt={String(props.alt || '')} />;
  },
}));

import type { CartItem } from '@/hooks/cart';
import { CartSidebarLineItem } from './cart-sidebar-line-item';

function makeItem(overrides: Partial<CartItem> = {}): CartItem {
  return {
    cartItemId: 'line-1',
    id: 'prod-1',
    name: 'iPhone 15',
    brand: 'Apple',
    price: 500000,
    quantity: 2,
    image: '/iphone.png',
    ...overrides,
  } as CartItem;
}

function setup(
  item: CartItem = makeItem(),
  overrides: Partial<React.ComponentProps<typeof CartSidebarLineItem>> = {}
) {
  const onRemove = vi.fn();
  const onUpdateQuantity = vi.fn();
  const onNegotiate = vi.fn();
  const onToggleAssurance = vi.fn();
  render(
    <CartSidebarLineItem
      item={item}
      basePath="/acme"
      hasPriceNegotiation
      cartMerchantContextMatches
      merchantSlug="acme"
      shippingInsuranceEnabled
      onRemove={onRemove}
      onUpdateQuantity={onUpdateQuantity}
      onNegotiate={onNegotiate}
      onToggleAssurance={onToggleAssurance}
      {...overrides}
    />
  );
  return { onRemove, onUpdateQuantity, onNegotiate, onToggleAssurance };
}

describe('CartSidebarLineItem', () => {
  it('renders the line details and wires quantity and remove actions', () => {
    const { onRemove, onUpdateQuantity } = setup();

    const productLinks = screen.getAllByRole('link', { name: 'iPhone 15' });
    expect(productLinks).toHaveLength(2);
    for (const link of productLinks) {
      expect(link).toHaveAttribute('href', expect.stringContaining('/acme'));
    }
    // 500,000 x 2
    expect(screen.getByText('₦1,000,000')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Remove item' }));
    expect(onRemove).toHaveBeenCalledWith('line-1');

    fireEvent.click(screen.getByRole('button', { name: 'Increase quantity' }));
    expect(onUpdateQuantity).toHaveBeenCalledWith('line-1', 3);

    fireEvent.click(screen.getByRole('button', { name: 'Decrease quantity' }));
    expect(onUpdateQuantity).toHaveBeenCalledWith('line-1', 1);
  });

  it('disables decrease at quantity 1', () => {
    setup(makeItem({ quantity: 1 }));

    expect(
      screen.getByRole('button', { name: 'Decrease quantity' })
    ).toBeDisabled();
  });

  it('offers negotiation for negotiable lines', () => {
    const { onNegotiate } = setup();

    fireEvent.click(screen.getByRole('button', { name: 'Negotiate' }));
    expect(onNegotiate).toHaveBeenCalledTimes(1);
    expect(onNegotiate.mock.calls[0][0]).toMatchObject({
      cartItemId: 'line-1',
    });
  });

  it('shows Best price for non-negotiable lines', () => {
    setup(makeItem({ brand: 'Samsung', name: 'Galaxy A54' }));

    expect(screen.getByText('Best price')).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Negotiate' })
    ).not.toBeInTheDocument();
  });

  it('shows the accepted badge for negotiated lines', () => {
    setup(makeItem({ negotiationStatus: 'accepted', negotiatedPrice: 450000 }));

    expect(screen.getByText(/Matched @/)).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Negotiate' })
    ).not.toBeInTheDocument();
  });

  it('shows Free gift for quiz voucher lines', () => {
    setup(makeItem({ quizAwardId: 'award-1', quizVoucherToken: 'tok' }));

    expect(screen.getByText('Free gift')).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Negotiate' })
    ).not.toBeInTheDocument();
  });

  it('toggles assurance and labels it per merchant', () => {
    const { onToggleAssurance } = setup();

    expect(screen.getByText('Order Protection')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('checkbox'));
    expect(onToggleAssurance).toHaveBeenCalledWith('line-1');
  });

  it('uses the Ogabassey assurance label for the ogabassey tenant', () => {
    setup(makeItem(), { merchantSlug: 'ogabassey' });

    expect(screen.getByText('Ogabassey Assurance')).toBeInTheDocument();
  });

  it('shows the fee and opt-out control for an untouched default-on line', () => {
    // hasAssurance: true as materialized by the Ogabassey default (the
    // shopper never touched the toggle): the fee must be visible and the
    // toggle must offer removal before checkout.
    const { onToggleAssurance } = setup(makeItem({ hasAssurance: true }), {
      merchantSlug: 'ogabassey',
    });

    expect(screen.getByText('Ogabassey Assurance')).toBeInTheDocument();
    expect(screen.getByText(/\+₦[\d,]+/)).toBeInTheDocument();
    expect(screen.getByRole('checkbox')).toBeChecked();
    fireEvent.click(screen.getByRole('checkbox'));
    expect(onToggleAssurance).toHaveBeenCalledWith('line-1');
  });

  it('hides assurance when the merchant context does not match', () => {
    setup(makeItem(), { cartMerchantContextMatches: false });

    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
  });

  it('keeps the removal control for an assured line when insurance is off', () => {
    // The merchant disabled the setting after the line was assured (or
    // the line restored from storage): the fee still charges, so the
    // toggle must stay visible as a removal control.
    const { onToggleAssurance } = setup(makeItem({ hasAssurance: true }), {
      merchantSlug: 'ogabassey',
      shippingInsuranceEnabled: false,
    });

    expect(screen.getByRole('checkbox')).toBeChecked();
    fireEvent.click(screen.getByRole('checkbox'));
    expect(onToggleAssurance).toHaveBeenCalledWith('line-1');
  });

  it('hides assurance for an unassured line when insurance is off', () => {
    setup(makeItem(), { shippingInsuranceEnabled: false });

    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
  });
});

it('shows all saved variant details in the cart drawer', () => {
  setup(
    makeItem({
      condition: 'new',
      variantAttributes: {
        storage: '512GB',
        sim_type: 'Physical + eSIM',
        color: 'Silver',
      },
    })
  );
  for (const value of [
    'Storage:',
    '512GB',
    'SIM type:',
    'Physical + eSIM',
    'Condition:',
    'Colour:',
    'Silver',
  ])
    expect(screen.getByText(value)).toBeVisible();
});

it('shows a conditioned drawer item exactly once with a formatted label', () => {
  setup(makeItem({ condition: 'open_box' }));
  expect(screen.getByText('Condition:')).toBeInTheDocument();
  const conditionElements = screen.getAllByText('Open Box');
  expect(conditionElements).toHaveLength(2);
  expect(conditionElements.some((el) => el.getAttribute('aria-hidden') === 'true')).toBe(true);
  expect(conditionElements.some((el) => el.classList.contains('sr-only'))).toBe(true);
  expect(screen.queryByText('open_box')).not.toBeInTheDocument();
});

it('keeps the removal notice and add-back action available in the Ogabassey drawer', () => {
  function DrawerLine() {
    const [hasAssurance, setHasAssurance] = useState(true);
    return (
      <CartSidebarLineItem
        item={makeItem({ hasAssurance })}
        basePath=""
        hasPriceNegotiation={false}
        cartMerchantContextMatches
        merchantSlug="ogabassey"
        shippingInsuranceEnabled
        onRemove={vi.fn()}
        onUpdateQuantity={vi.fn()}
        onNegotiate={vi.fn()}
        onToggleAssurance={() => setHasAssurance(!hasAssurance)}
      />
    );
  }
  render(<DrawerLine />);
  fireEvent.click(screen.getByRole('checkbox'));
  expect(screen.getByRole('status')).toHaveTextContent(
    /won’t include screen and liquid damage protection/i
  );
  fireEvent.click(screen.getByRole('button', { name: 'Add Assurance back' }));
  expect(screen.getByRole('checkbox')).toBeChecked();
  expect(screen.getByRole('status')).toBeEmptyDOMElement();
});

it('keeps the opt-out control for already-assured accessories while hiding new opt-ins', () => {
  const { rerender } = render(
    <CartSidebarLineItem
      item={makeItem({
        name: '20W USB-C Charger',
        category: 'Accessories',
        hasAssurance: true,
      })}
      basePath=""
      hasPriceNegotiation={false}
      cartMerchantContextMatches
      merchantSlug="ogabassey"
      shippingInsuranceEnabled
      onRemove={vi.fn()}
      onUpdateQuantity={vi.fn()}
      onNegotiate={vi.fn()}
      onToggleAssurance={vi.fn()}
    />
  );

  expect(screen.getByRole('checkbox')).toBeChecked();

  rerender(
    <CartSidebarLineItem
      item={makeItem({
        name: '20W USB-C Charger',
        category: 'Accessories',
        hasAssurance: false,
      })}
      basePath=""
      hasPriceNegotiation={false}
      cartMerchantContextMatches
      merchantSlug="ogabassey"
      shippingInsuranceEnabled
      onRemove={vi.fn()}
      onUpdateQuantity={vi.fn()}
      onNegotiate={vi.fn()}
      onToggleAssurance={vi.fn()}
    />
  );

  expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
});
