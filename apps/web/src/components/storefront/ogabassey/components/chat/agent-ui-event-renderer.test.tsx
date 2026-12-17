import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { AnchorHTMLAttributes, ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { StorefrontAgentUiEvent } from '@/schemas/storefront-agent-ui-contract';
import { AgentUiEventRenderer } from './agent-ui-event-renderer';

const mocks = vi.hoisted(() => ({
  addToCart: vi.fn(),
  cart: [] as { id: string; quantity: number }[],
  merchant: null as { country?: string; payout_currency?: string } | null,
  setIsCartOpen: vi.fn(),
}));

vi.mock('@/hooks/cart', () => ({
  useCart: () => ({
    addToCart: mocks.addToCart,
    cart: mocks.cart,
    setIsCartOpen: mocks.setIsCartOpen,
  }),
}));

vi.mock('@/hooks/merchant', () => ({
  useMerchantSafe: () => ({
    basePath: '/ogabassey',
    merchant: mocks.merchant,
  }),
}));

vi.mock('@/components/storefront/cdn-format-image', () => ({
  CdnFormatImage: ({ alt }: { alt: string }) => <span>{alt} image</span>,
}));

vi.mock('next/link', () => ({
  default: ({
    children,
    href,
    ...props
  }: Omit<AnchorHTMLAttributes<HTMLAnchorElement>, 'href'> & {
    children: ReactNode;
    href: string;
  }) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));

function event(
  overrides: Partial<StorefrontAgentUiEvent['products'][number]> = {}
): StorefrontAgentUiEvent {
  return {
    intent: 'discover',
    products: [
      {
        brand: 'Apple',
        category: 'Smartphones',
        description: 'Current catalog product',
        hasVariants: false,
        id: 'product-1',
        imageUrl: 'https://cdn.example.com/iphone.jpg',
        manageStock: true,
        name: 'iPhone 16',
        price: 1_200_000,
        slug: 'iphone-16',
        stock: 3,
        ...overrides,
      },
    ],
    title: 'Products I found',
    type: 'present_products',
  };
}

describe('AgentUiEventRenderer', () => {
  it('preserves fulfilled confirmations when the chat closes and reopens', async () => {
    const events = [{ ...event({ manageStock: false }), intent: 'add_to_cart' as const }];
    const first = render(<AgentUiEventRenderer events={events} />);
    await userEvent.setup().click(screen.getByRole('button', { name: 'Add to cart' }));
    mocks.cart = [{ id: 'product-1', quantity: 1 }];
    first.unmount();
    render(<AgentUiEventRenderer events={events} />);
    expect(screen.getByRole('button', { name: 'Added' })).toBeDisabled();
  });
  it('fulfills an add confirmation once and allows restoring its removed delta', async () => {
    mocks.cart = [{ id: 'product-1', quantity: 1 }];
    const events = [{ ...event({ quantity: 2, manageStock: false }), intent: 'add_to_cart' as const }];
    const { rerender } = render(<AgentUiEventRenderer events={events} />);
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Add 2 to cart' }));
    mocks.cart = [{ id: 'product-1', quantity: 3 }];
    rerender(<AgentUiEventRenderer events={events} />);
    expect(screen.getByRole('button', { name: 'Added' })).toBeDisabled();
    mocks.cart = [{ id: 'product-1', quantity: 2 }];
    rerender(<AgentUiEventRenderer events={events} />);
    await user.click(screen.getByRole('button', { name: 'Add to cart' }));
    expect(mocks.addToCart).toHaveBeenLastCalledWith(expect.objectContaining({ id: 'product-1' }), 1);
  });
  it('caps additional units at remaining stock without changing catalog stock', async () => {
    mocks.cart = [{ id: 'product-1', quantity: 2 }];
    render(<AgentUiEventRenderer events={[{ ...event({ quantity: 2, stock: 3 }), intent: 'add_to_cart' }]} />);
    await userEvent.setup().click(screen.getByRole('button', { name: 'Add to cart' }));
    expect(mocks.addToCart).toHaveBeenCalledWith(expect.objectContaining({ id: 'product-1', stock: 3 }), 1);
  });

  it('disables additional units when the cart already contains all managed stock', () => {
    mocks.cart = [{ id: 'product-1', quantity: 3 }];
    render(<AgentUiEventRenderer events={[{ ...event({ stock: 3 }), intent: 'add_to_cart' }]} />);
    expect(screen.getByRole('button', { name: 'Out of stock' })).toBeDisabled();
  });
  it('allows an explicit add action for a product already in the cart', async () => {
    mocks.cart = [{ id: 'product-1', quantity: 1 }];
    render(<AgentUiEventRenderer events={[{ ...event(), intent: 'add_to_cart' }]} />);
    await userEvent.setup().click(screen.getByRole('button', { name: 'Add to cart' }));
    expect(mocks.addToCart).toHaveBeenCalledWith(expect.objectContaining({ id: 'product-1' }), 1);
  });
  it.each([
    { hasConditionOffers: true },
    { variantModel: 'sku_matrix' },
    { availableConditions: ['New', 'Used'] },
    { condition: 'used' },
    { condition: 'open_box' },
    { minimumOrderQuantity: 3 },
  ])('requires PDP selection without variants for %j', (metadata) => {
    const base = event();
    render(
      <AgentUiEventRenderer
        events={[
          {
            ...base,
            products: base.products.map((product) => ({
              ...product,
              ...metadata,
            })),
          },
        ]}
      />
    );
    expect(
      screen.getByRole('link', { name: 'Choose options' })
    ).toHaveAttribute('href');
    expect(screen.queryByRole('button', { name: /Add.*cart/ })).toBeNull();
  });
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.cart = [];
  });

  it('renders product cards and storefront-owned actions', () => {
    render(<AgentUiEventRenderer events={[event()]} />);

    expect(screen.getByRole('article', { name: 'iPhone 16' })).toBeDefined();
    expect(screen.getByText(/1,200,000/)).toBeDefined();
    expect(screen.getByRole('link', { name: 'View product' })).toHaveAttribute(
      'href',
      '/ogabassey/smartphones/iphone-16'
    );
    expect(screen.getByRole('button', { name: 'Add to cart' })).toBeEnabled();
    expect(
      screen.getByText(
        'Want to narrow these down? Tell me your budget, preferred brand, or what matters most.'
      )
    ).toBeInTheDocument();
  });

  it('does not show the refinement prompt for an add-to-cart confirmation', () => {
    render(
      <AgentUiEventRenderer events={[{ ...event(), intent: 'add_to_cart' }]} />
    );

    expect(screen.queryByText(/Want to narrow these down/)).toBeNull();
  });

  it('adds a validated catalog product through the existing cart context', async () => {
    const user = userEvent.setup();
    render(<AgentUiEventRenderer events={[event()]} />);

    await user.click(screen.getByRole('button', { name: 'Add to cart' }));

    expect(mocks.addToCart).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 'product-1',
        name: 'iPhone 16',
        price: 1_200_000,
        slug: 'iphone-16',
      }),
      1
    );
    expect(mocks.setIsCartOpen).toHaveBeenCalledWith(true);
  });

  it('adds the bounded quantity requested through the commerce tool', async () => {
    const user = userEvent.setup();
    render(<AgentUiEventRenderer events={[event({ quantity: 2 })]} />);

    await user.click(screen.getByRole('button', { name: 'Add 2 to cart' }));

    expect(mocks.addToCart).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'product-1' }),
      2
    );
  });

  it('routes variant products to option selection instead of bypassing it', () => {
    render(<AgentUiEventRenderer events={[event({ hasVariants: true })]} />);

    expect(
      screen.getByRole('link', { name: 'Choose options' })
    ).toHaveAttribute('href', '/ogabassey/smartphones/iphone-16');
    expect(screen.queryByRole('button', { name: 'Add to cart' })).toBeNull();
  });

  it('does not advertise an unverified parent price for a selectable product', () => {
    render(<AgentUiEventRenderer events={[event({ hasVariants: true })]} />);

    expect(screen.queryByText(/1,200,000/)).toBeNull();
    expect(screen.getByText('Choose options to see the price')).toBeDefined();
  });

  it('shows the fixed price while sending a single-condition product to the PDP', () => {
    render(<AgentUiEventRenderer events={[event({ condition: 'new' })]} />);

    expect(screen.getByText('₦1,200,000')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Choose options' })).toHaveAttribute('href');
    expect(screen.queryByRole('button', { name: /Add.*cart/ })).toBeNull();
  });

  it('does not round fractional catalog prices on product cards', () => {
    render(<AgentUiEventRenderer events={[event({ price: 189_246.51, condition: 'new' })]} />);
    expect(screen.getByText('₦189,246.51')).toBeInTheDocument();
  });

  it('caps a request for five units at managed stock of two', async () => {
    render(
      <AgentUiEventRenderer events={[event({ quantity: 5, stock: 2 })]} />
    );
    await userEvent
      .setup()
      .click(screen.getByRole('button', { name: 'Add 2 to cart' }));
    expect(mocks.addToCart).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'product-1' }),
      2
    );
  });

  it('allows re-adding after the live cart removes the product', async () => {
    mocks.cart = [{ id: 'product-1', quantity: 1 }];
    const { rerender } = render(<AgentUiEventRenderer events={[event()]} />);
    expect(screen.getByRole('button', { name: 'Added' })).toBeDisabled();
    mocks.cart = [];
    rerender(<AgentUiEventRenderer events={[event()]} />);
    await userEvent
      .setup()
      .click(screen.getByRole('button', { name: 'Add to cart' }));
    expect(mocks.addToCart).toHaveBeenCalledTimes(1);
  });

  it('links to the product page when the available quantity is unknown', () => {
    render(<AgentUiEventRenderer events={[event({ stock: null })]} />);
    expect(screen.getByRole('link', { name: 'Order on page' })).toHaveAttribute('href');
    expect(screen.queryByRole('button', { name: 'Add to cart' })).toBeNull();
  });

  it('does not enable add-to-cart for managed products without stock', () => {
    render(<AgentUiEventRenderer events={[event({ stock: 0 })]} />);

    expect(screen.getByRole('button', { name: 'Out of stock' })).toBeDisabled();
  });

  it('drops events that do not match the allowlisted registry', () => {
    const untrustedEvent = {
      ...event(),
      action: { type: 'complete_purchase' },
    } as unknown as StorefrontAgentUiEvent;

    const { container } = render(
      <AgentUiEventRenderer events={[untrustedEvent]} />
    );

    expect(container).toBeEmptyDOMElement();
  });

  it('formats card prices in the resolved merchant currency', () => {
    mocks.merchant = { country: 'GH', payout_currency: 'GHS' };

    try {
      render(<AgentUiEventRenderer events={[event()]} />);

      expect(screen.getByText('GH₵1,200,000')).toBeInTheDocument();
    } finally {
      mocks.merchant = null;
    }
  });

  it('falls back to naira pricing without merchant context', () => {
    mocks.merchant = null;

    render(<AgentUiEventRenderer events={[event()]} />);

    expect(screen.getByText('₦1,200,000')).toBeInTheDocument();
  });
});
