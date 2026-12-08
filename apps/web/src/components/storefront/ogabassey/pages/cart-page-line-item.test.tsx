import { fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import type { CartItem } from '@/hooks/cart';
import { CartPageLineItem } from './cart-page-line-item';

vi.mock('next/link', () => ({
  default: ({
    children,
    href,
    ...props
  }: {
    children: React.ReactNode;
    href: string;
  } & Record<string, unknown>) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));

vi.mock('next/image', () => ({
  default: ({
    alt,
    fill: _fill,
    ...props
  }: React.ImgHTMLAttributes<HTMLImageElement> & { fill?: boolean }) => (
    <img alt={alt} {...props} />
  ),
}));

// Line-item images now render through CdnFormatImage (explicit per-format
// <picture>); surface it as a plain <img> so these tests keep asserting cart
// line-item behavior.
vi.mock('@/components/storefront/cdn-format-image', () => ({
  CdnFormatImage: ({
    alt,
    fill: _fill,
    preload,
    ...props
  }: React.ImgHTMLAttributes<HTMLImageElement> & {
    fill?: boolean;
    preload?: boolean;
  }) => (
    <img
      alt={alt}
      data-preload={preload ? 'true' : undefined}
      {...props}
    />
  ),
}));

const cartItem = {
  id: 'p1',
  cartItemId: 'ci-1',
  name: 'Test Gadget',
  description: 'A test gadget.',
  status: 'active',
  price: 25000,
  manage_stock: true,
  stock: 8,
  quantity: 2,
  image: '/gadget.jpg',
  imageLarge: '/gadget-large.jpg',
  imageHint: 'gadget product photo',
  category: 'electronics',
  brand: 'Brand',
  gtin: '',
  mpn: '',
  condition: 'new',
  hasAssurance: true,
} satisfies CartItem;

function renderLineItem(
  overrides: Partial<CartItem> = {},
  propOverrides: Partial<
    Pick<
      React.ComponentProps<typeof CartPageLineItem>,
      'isFirstItem' | 'shippingInsuranceEnabled' | 'hasPriceNegotiation'
    >
  > = {}
) {
  const props = {
    hasPriceNegotiation: true,
    item: { ...cartItem, ...overrides },
    merchantSlug: 'ogabassey',
    onOpenItemNegotiation: vi.fn(),
    onRemove: vi.fn(),
    onToggleAssurance: vi.fn(),
    onUpdateQuantity: vi.fn(),
    productHref: '/test-store/electronics/test-gadget',
    shippingInsuranceEnabled: true,
    ...propOverrides,
  };

  render(<CartPageLineItem {...props} />);

  return props;
}

describe('CartPageLineItem', () => {
  it('keeps the product image inside the neutral image surface', () => {
    renderLineItem();

    expect(
      screen
        .getByAltText('Test Gadget')
        .closest('.ogabassey-cart-page__image')
    ).toBeInTheDocument();
  });

  it('wires quantity and assurance controls to the cart callbacks', () => {
    const props = renderLineItem();

    fireEvent.click(screen.getByRole('button', { name: /decrease quantity/i }));
    fireEvent.click(screen.getByRole('button', { name: /increase quantity/i }));
    fireEvent.click(screen.getByRole('checkbox'));

    expect(props.onUpdateQuantity).toHaveBeenCalledWith('ci-1', 1);
    expect(props.onUpdateQuantity).toHaveBeenCalledWith('ci-1', 3);
    expect(props.onToggleAssurance).toHaveBeenCalledWith('ci-1');
  });

  it('normalizes invalid persisted quantities before rendering controls', () => {
    const props = renderLineItem({ quantity: Number.NaN });

    const decreaseButton = screen.getByRole('button', {
      name: /decrease quantity/i,
    });

    expect(decreaseButton).toBeDisabled();
    expect(screen.getByText('0')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /increase quantity/i }));

    expect(props.onUpdateQuantity).toHaveBeenCalledWith('ci-1', 1);
  });

  it('keeps the removal control for an assured line when insurance is off', () => {
    const props = renderLineItem(
      { hasAssurance: true },
      { shippingInsuranceEnabled: false }
    );

    fireEvent.click(screen.getByRole('checkbox'));
    expect(props.onToggleAssurance).toHaveBeenCalledWith('ci-1');
  });

  it('hides assurance for an unassured line when insurance is off', () => {
    renderLineItem(
      { hasAssurance: false },
      { shippingInsuranceEnabled: false }
    );

    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
  });

  it('explains lost protection on the routed cart page and restores it', () => {
    function CartLine() {
      const [hasAssurance, setHasAssurance] = useState(true);
      return (
        <CartPageLineItem
          hasPriceNegotiation={false}
          item={{ ...cartItem, price: 150000, hasAssurance }}
          merchantSlug="ogabassey"
          onOpenItemNegotiation={vi.fn()}
          onRemove={vi.fn()}
          onToggleAssurance={() => setHasAssurance((current) => !current)}
          onUpdateQuantity={vi.fn()}
          productHref="/test-store/electronics/test-gadget"
          shippingInsuranceEnabled
        />
      );
    }

    render(<CartLine />);
    expect(screen.getByRole('status')).toBeEmptyDOMElement();

    fireEvent.click(screen.getByRole('checkbox'));

    expect(screen.getByRole('status')).toHaveTextContent(
      /won’t include screen and liquid damage protection/i
    );
    expect(screen.getByText(/screen protector/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Add Assurance back' }));

    expect(screen.getByRole('checkbox')).toBeChecked();
    expect(screen.getByRole('status')).toBeEmptyDOMElement();
  });
});

it('shows the exact saved variant on the full cart page', () => {
  renderLineItem({
    variantAttributes: {
      storage: '512GB',
      sim_type: 'Physical + eSIM',
      color: 'Silver',
    },
  });
  for (const value of ['512GB', 'Physical + eSIM', 'Silver'])
    expect(screen.getByText(value)).toBeVisible();
  expect(screen.getByText('Storage:')).toHaveClass('sr-only');
});

it('omits the empty extras area when protection and negotiation are unavailable', () => {
  renderLineItem(
    { hasAssurance: false },
    { shippingInsuranceEnabled: false, hasPriceNegotiation: false }
  );
  expect(
    screen.queryByRole('group', { name: 'Product extras' })
  ).not.toBeInTheDocument();
});

it('preserves opt-out for already-assured accessories while hiding new opt-ins', () => {
  renderLineItem({
    name: 'MagSafe Case',
    category: 'Accessories',
    price: 150000,
    hasAssurance: true,
  });
  expect(screen.getByRole('checkbox')).toBeChecked();

  renderLineItem({
    cartItemId: 'ci-acc-off',
    name: 'MagSafe Case',
    category: 'Accessories',
    price: 150000,
    hasAssurance: false,
  });
  expect(screen.getAllByRole('checkbox')).toHaveLength(1);
});

it('prioritizes the first cart item image and keeps subsequent item images lazy', () => {
  const { rerender } = render(
    <CartPageLineItem
      hasPriceNegotiation={false}
      isFirstItem
      item={cartItem}
      merchantSlug="ogabassey"
      onOpenItemNegotiation={vi.fn()}
      onRemove={vi.fn()}
      onToggleAssurance={vi.fn()}
      onUpdateQuantity={vi.fn()}
      productHref="/ogabassey/electronics/test-gadget"
    />
  );

  const firstImg = screen.getByRole('img', { name: 'Test Gadget' });
  expect(firstImg).toHaveAttribute('loading', 'eager');
  expect(firstImg).toHaveAttribute('fetchpriority', 'high');
  expect(firstImg).toHaveAttribute('data-preload', 'true');

  rerender(
    <CartPageLineItem
      hasPriceNegotiation={false}
      isFirstItem={false}
      item={cartItem}
      merchantSlug="ogabassey"
      onOpenItemNegotiation={vi.fn()}
      onRemove={vi.fn()}
      onToggleAssurance={vi.fn()}
      onUpdateQuantity={vi.fn()}
      productHref="/ogabassey/electronics/test-gadget"
    />
  );

  const nextImg = screen.getByRole('img', { name: 'Test Gadget' });
  expect(nextImg).toHaveAttribute('loading', 'lazy');
  expect(nextImg).not.toHaveAttribute('fetchpriority');
  expect(nextImg).not.toHaveAttribute('data-preload');

  rerender(
    <CartPageLineItem
      hasPriceNegotiation={false}
      isFirstItem
      item={{ ...cartItem, image: '' }}
      merchantSlug="ogabassey"
      onOpenItemNegotiation={vi.fn()}
      onRemove={vi.fn()}
      onToggleAssurance={vi.fn()}
      onUpdateQuantity={vi.fn()}
      productHref="/ogabassey/electronics/test-gadget"
    />
  );

  const placeholderImg = screen.getByRole('img', { name: 'Test Gadget' });
  expect(placeholderImg).toHaveAttribute('loading', 'lazy');
  expect(placeholderImg).not.toHaveAttribute('fetchpriority');
  expect(placeholderImg).not.toHaveAttribute('data-preload');

  for (const explicitPlaceholder of ['/placeholder.png', '/placeholder.svg?v=1']) {
    rerender(
      <CartPageLineItem
        hasPriceNegotiation={false}
        isFirstItem
        item={{ ...cartItem, image: explicitPlaceholder }}
        merchantSlug="ogabassey"
        onOpenItemNegotiation={vi.fn()}
        onRemove={vi.fn()}
        onToggleAssurance={vi.fn()}
        onUpdateQuantity={vi.fn()}
        productHref="/ogabassey/electronics/test-gadget"
      />
    );

    const explicitPlaceholderImg = screen.getByRole('img', {
      name: 'Test Gadget',
    });
    expect(explicitPlaceholderImg).toHaveAttribute('loading', 'lazy');
    expect(explicitPlaceholderImg).not.toHaveAttribute('fetchpriority');
    expect(explicitPlaceholderImg).not.toHaveAttribute('data-preload');
  }
});
