import { resolveVariantSelection } from '@baci/shared/lib/product-default-variant';
import { fireEvent, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Product as CartProduct } from '@/lib/products';
import {
  OgabasseyPdpCriticalCommerceClient,
  OgabasseyPdpCriticalCommerceProvider,
  OgabasseyPdpCriticalCommerceSummary,
} from './critical-commerce.client';

vi.mock('@baci/shared/lib/product-default-variant', { spy: true });

const cartMocks = vi.hoisted(() => ({
  addToCart: vi.fn(),
  cart: [] as Array<Record<string, unknown>>,
  removeFromCart: vi.fn(),
  setIsCartOpen: vi.fn(),
  updateQuantity: vi.fn(),
}));

vi.mock('@/hooks/cart', () => ({
  useCart: () => ({
    addToCart: cartMocks.addToCart,
    cart: cartMocks.cart,
    removeFromCart: cartMocks.removeFromCart,
    setIsCartOpen: cartMocks.setIsCartOpen,
    updateQuantity: cartMocks.updateQuantity,
  }),
}));

vi.mock('next/link', () => ({
  default: ({
    children,
    href,
    prefetch,
    ...props
  }: {
    children: ReactNode;
    href: string;
    prefetch?: boolean;
  }) => (
    <a href={href} data-prefetch={String(prefetch)} {...props}>
      {children}
    </a>
  ),
}));

beforeEach(() => {
  cartMocks.addToCart.mockClear();
  cartMocks.removeFromCart.mockClear();
  cartMocks.setIsCartOpen.mockClear();
  cartMocks.updateQuantity.mockClear();
  cartMocks.cart = [];
});

const cartProduct: CartProduct = {
  brand: 'Dell',
  condition: 'used',
  description: 'Dell Alienware m18 R3 (RTX 5080)',
  gtin: '',
  id: 'product-1',
  image: 'https://cdn.ogabassey.com/alienware.avif',
  imageHint: 'Dell Alienware m18 R3 (RTX 5080)',
  imageLarge: 'https://cdn.ogabassey.com/alienware.avif',
  manage_stock: true,
  mpn: 'dell-alienware-m18-r3-rtx-5080',
  name: 'Dell Alienware m18 R3 (RTX 5080)',
  price: 7_098_000,
  status: 'active',
  stock: 4,
};

const variantCartProduct: CartProduct = {
  ...cartProduct,
  has_variants: true,
  price: 237_674.42,
  variants: [
    {
      attributes: { ram: '4GB', storage: '128GB' },
      id: 'variant-128-4',
      merchant_id: 'merchant-1',
      price_override: 237_674.42,
      product_id: 'product-1',
      stock_quantity: 10,
    },
    {
      attributes: { ram: '8GB', storage: '256GB' },
      id: 'variant-256-8',
      merchant_id: 'merchant-1',
      price_override: 278_418.6,
      product_id: 'product-1',
      stock_quantity: 8,
    },
  ],
};

describe('OgabasseyPdpCriticalCommerceClient', () => {
  it('shares the exact purchase selection with the connectivity notice', () => {
    vi.mocked(resolveVariantSelection).mockClear();
    const variants = (variantCartProduct.variants ?? []).map((variant) => ({
      ...variant,
      attributes: { ...variant.attributes, connectivity: 'Wi-Fi Only' },
    }));
    render(
      <OgabasseyPdpCriticalCommerceProvider
        cartProduct={{ ...variantCartProduct, variants }}
        initialVariantSelection={{ variantId: 'variant-256-8' }}
        variantCount={2}
      >
        <OgabasseyPdpCriticalCommerceSummary />
      </OgabasseyPdpCriticalCommerceProvider>
    );
    expect(screen.getByText(/Listed as Wi-Fi only/)).toBeInTheDocument();
    expect(resolveVariantSelection).toHaveBeenCalledTimes(1);
  });

  it('renders only Add to cart initially and transforms into the In Cart stepper with View cart beside it once in cart', () => {
    const { rerender } = render(
      <OgabasseyPdpCriticalCommerceClient
        cartHref="/cart"
        cartProduct={cartProduct}
        productName={cartProduct.name}
        variantCount={1}
      />
    );

    expect(
      screen.queryByRole('link', { name: /view cart/i })
    ).not.toBeInTheDocument();
    expect(screen.queryByText('In Cart')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /add to cart/i }));

    expect(cartMocks.addToCart).toHaveBeenCalledWith(cartProduct, 1, {
      condition: 'used',
    });
    expect(cartMocks.setIsCartOpen).not.toHaveBeenCalled();

    cartMocks.cart = [
      {
        cartItemId: 'product-1::condition=used',
        condition: 'used',
        id: 'product-1',
        quantity: 1,
      },
    ];
    rerender(
      <OgabasseyPdpCriticalCommerceClient
        cartHref="/cart"
        cartProduct={cartProduct}
        productName={cartProduct.name}
        variantCount={1}
      />
    );

    expect(
      screen.queryByRole('button', { name: /add to cart/i })
    ).not.toBeInTheDocument();
    expect(screen.getByText('In Cart')).toBeInTheDocument();
    expect(screen.getByText('1')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /view cart/i })).toHaveAttribute(
      'href',
      '/cart'
    );

    fireEvent.click(screen.getByRole('button', { name: /increase quantity/i }));
    expect(cartMocks.addToCart).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'product-1' }),
      1,
      expect.objectContaining({ condition: 'used' })
    );

    fireEvent.click(
      screen.getByRole('button', { name: /remove .* from cart/i })
    );
    expect(cartMocks.removeFromCart).toHaveBeenCalledWith(
      'product-1::condition=used',
      undefined
    );
  });

  it('omits the variant hint without renderable selectors', () => {
    render(
      <OgabasseyPdpCriticalCommerceClient
        cartHref="/cart"
        cartProduct={cartProduct}
        productName={cartProduct.name}
        variantCount={2}
      />
    );

    expect(
      screen.queryByText('Choose options below before checkout.')
    ).not.toBeInTheDocument();
  });

  it('adds the selected variant identity, attributes, price, and stock to cart', () => {
    render(
      <OgabasseyPdpCriticalCommerceClient
        cartHref="/cart"
        cartProduct={variantCartProduct}
        productName={variantCartProduct.name}
        variantAxes={['storage', 'ram']}
        variantCount={2}
      />
    );

    expect(
      screen.getByRole('button', { name: /select 128gb storage/i })
    ).toHaveAttribute('aria-pressed', 'true');

    fireEvent.click(
      screen.getByRole('button', { name: /select 256gb storage/i })
    );

    expect(screen.getByRole('button', { name: /select 8gb ram/i }))
      .toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: /add to cart/i })).toBeEnabled();

    fireEvent.click(screen.getByRole('button', { name: /select 8gb ram/i }));
    fireEvent.click(screen.getByRole('button', { name: /add to cart/i }));

    expect(cartMocks.addToCart).toHaveBeenCalledWith(
      expect.objectContaining({
        price: 278_418.6,
        stock: 8,
      }),
      1,
      expect.objectContaining({
        condition: 'used',
        storage: '256GB',
        variantAttributes: {
          ram: '8GB',
          storage: '256GB',
        },
        variantId: 'variant-256-8',
      })
    );
    expect(cartMocks.setIsCartOpen).not.toHaveBeenCalled();
  });

  it('omits cart condition options when the cart product has no condition', () => {
    const cartProductWithoutCondition = {
      ...cartProduct,
      condition: undefined,
    };

    render(
      <OgabasseyPdpCriticalCommerceClient
        cartHref="/cart"
        cartProduct={cartProductWithoutCondition}
        productName={cartProduct.name}
        variantCount={1}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: /add to cart/i }));

    expect(cartMocks.addToCart).toHaveBeenCalledWith(
      cartProductWithoutCondition,
      1,
      undefined
    );
  });

  it('renders the live summary price in NGN by default', () => {
    render(
      <OgabasseyPdpCriticalCommerceProvider
        cartProduct={cartProduct}
        variantCount={1}
      >
        <OgabasseyPdpCriticalCommerceSummary />
      </OgabasseyPdpCriticalCommerceProvider>
    );

    expect(screen.getByText('₦7,098,000')).toBeInTheDocument();
  });

  it('renders the live summary price in the merchant-resolved currency', () => {
    render(
      <OgabasseyPdpCriticalCommerceProvider
        cartProduct={cartProduct}
        currency={{ code: 'GHS', symbol: 'GH₵', locale: 'en-GH' }}
        variantCount={1}
      >
        <OgabasseyPdpCriticalCommerceSummary />
      </OgabasseyPdpCriticalCommerceProvider>
    );

    expect(screen.getByText('GH₵7,098,000')).toBeInTheDocument();
    expect(screen.queryByText(/₦/)).not.toBeInTheDocument();
  });
});
