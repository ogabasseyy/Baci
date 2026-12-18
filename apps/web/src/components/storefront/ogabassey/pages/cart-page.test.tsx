import { fireEvent, render, screen } from '@testing-library/react';
import type React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

// ── Mocks ────────────────────────────────────────────────────────────────────

vi.mock('@/env', () => ({
  getSupabaseUrl: () => 'https://test.supabase.co',
  getSupabaseAnonKey: () => 'test-anon-key',
  getSupabaseServiceRoleKey: () => 'test-service-role-key',
  getRootDomain: () => 'localhost',
}));

vi.mock('@/lib/storefront-price-negotiation', () => ({
  hasStorefrontPriceNegotiation: vi.fn(() => true),
}));

let mockMerchant: { id: string; slug: string } | null = {
  id: 'merchant-abc',
  slug: 'test-store',
};

vi.mock('@/hooks/use-merchant-client', () => ({
  useMerchantSafe: () =>
    mockMerchant
      ? { merchant: mockMerchant, basePath: `/${mockMerchant.slug}` }
      : null,
}));

vi.mock('@/contexts/auth-context', () => ({
  useAuthSafe: () => ({ user: null }),
}));

const mockApplyNegotiatedPrice = vi.fn();
const mockApplyCartWideNegotiation = vi.fn();
const mockClearNegotiatedPrice = vi.fn();

type MockCartItem = {
  id: string;
  cartItemId: string;
  name: string;
  price: number;
  quantity: number;
  image: string;
  category: string;
  brand: string;
  negotiatedPrice?: number;
  negotiationStatus?: 'accepted';
  quizAwardId?: string;
  quizVoucherToken?: string;
};

let mockCartItems: MockCartItem[] = [
  {
    id: 'p1',
    cartItemId: 'ci-1',
    name: 'Test Gadget',
    price: 25000,
    quantity: 1,
    image: '/gadget.jpg',
    category: 'electronics',
    brand: 'Brand',
    negotiatedPrice: 20000,
    negotiationStatus: 'accepted' as const,
  },
];

vi.mock('@/hooks/cart', () => ({
  useCart: () => ({
    cart: mockCartItems,
    removeFromCart: vi.fn(),
    updateQuantity: vi.fn(),
    applyNegotiatedPrice: mockApplyNegotiatedPrice,
    applyCartWideNegotiation: mockApplyCartWideNegotiation,
    clearNegotiatedPrice: mockClearNegotiatedPrice,
    toggleAssurance: vi.fn(),
    cartTotal: 20000,
    merchantSlug: 'test-store',
  }),
}));

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn() }),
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
  CdnFormatImage: (props: Record<string, unknown>) => (
    <img
      {...Object.fromEntries(
        Object.entries(props).filter(
          ([key]) => key !== 'fill' && key !== 'preload',
        ),
      )}
      alt={String(props.alt || '')}
    />
  ),
}));

vi.mock('../components/AdUnit', () => ({
  AdUnit: () => <div data-testid="ad-unit" />,
}));

vi.mock('../components/empty-state', () => ({
  EmptyState: () => <div data-testid="empty-state" />,
}));

vi.mock('../components/CheckoutIdentityModal', () => ({
  CheckoutIdentityModal: () => null,
}));

vi.mock('@/lib/supabase/client', () => ({
  createClient: () => ({
    auth: { getUser: vi.fn().mockResolvedValue({ data: { user: null } }) },
    from: () => ({ insert: vi.fn().mockResolvedValue({ error: null }) }),
  }),
}));

// ── Import after mocks ──────────────────────────────────────────────────────

import { hasStorefrontPriceNegotiation } from '@/lib/storefront-price-negotiation';
import { CartPage } from './cart-page';

// ── Tests ────────────────────────────────────────────────────────────────────

describe('CartPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(hasStorefrontPriceNegotiation).mockReturnValue(true);
    mockMerchant = { id: 'merchant-abc', slug: 'test-store' };
    mockCartItems = [
      {
        id: 'p1',
        cartItemId: 'ci-1',
        name: 'Test Gadget',
        price: 25000,
        quantity: 1,
        image: '/gadget.jpg',
        category: 'electronics',
        brand: 'Brand',
        negotiatedPrice: 20000,
        negotiationStatus: 'accepted' as const,
      },
    ];
  });

  it('renders cart items', () => {
    render(<CartPage />);
    expect(screen.getByText('Test Gadget')).toBeInTheDocument();
  });

  it('does not render a stray continue-shopping link in the page header', () => {
    render(<CartPage />);

    expect(
      screen.queryByRole('link', { name: 'Continue Shopping' })
    ).not.toBeInTheDocument();
  });

  it('renders the cart-specific empty state when no items are in the cart', () => {
    mockCartItems = [];

    render(<CartPage />);

    expect(
      screen.getByRole('heading', { name: 'Your cart is empty' })
    ).toBeInTheDocument();
    expect(
      screen.getByText(/Add phones, accessories, or repair services/i)
    ).toBeInTheDocument();
    expect(
      screen.queryByText(/currently not available/i)
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole('link', { name: /start shopping/i })
    ).toHaveAttribute('href', '/test-store');
    expect(
      screen.getByRole('link', { name: 'Browse smartphones' })
    ).toHaveAttribute('href', '/test-store/smartphones');
  });

  it('links cart items to canonical product routes', () => {
    render(<CartPage />);
    expect(screen.getAllByRole('link', { name: /test gadget/i })[0]).toHaveAttribute(
      'href',
      '/test-store/electronics/test-gadget'
    );
  });

  it('renders negotiate total button', () => {
    render(<CartPage />);
    expect(
      screen.getByRole('button', { name: /bulk negotiate/i })
    ).toBeInTheDocument();
  });

  it('opens negotiation modal with correct type when negotiate total is clicked', () => {
    // The fixture has an individual offer, so a whole-cart negotiation must
    // confirm clearing it first before the modal opens.
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(true);
    render(<CartPage />);
    fireEvent.click(
      screen.getByRole('button', { name: /bulk negotiate/i })
    );
    expect(confirmSpy).toHaveBeenCalled();
    expect(mockClearNegotiatedPrice).toHaveBeenCalledWith('ci-1');
    expect(screen.getByPlaceholderText('Enter amount...')).toBeInTheDocument();
    confirmSpy.mockRestore();
  });

  it('does not open negotiation modal when merchant is unavailable', () => {
    mockMerchant = null;
    render(<CartPage />);
    const negotiateBtn = screen.getByRole('button', {
      name: /bulk negotiate/i,
    });
    fireEvent.click(negotiateBtn);
    expect(
      screen.queryByPlaceholderText('Enter amount...')
    ).not.toBeInTheDocument();
  });

  it('hides negotiation controls and ignores negotiated price when not entitled', () => {
    vi.mocked(hasStorefrontPriceNegotiation).mockReturnValue(false);
    render(<CartPage />);

    // Should not render Negotiate Total button
    expect(
      screen.queryByRole('button', { name: /bulk negotiate/i })
    ).not.toBeInTheDocument();

    // Should display original subtotal (25000) instead of negotiated (20000)
    expect(screen.getAllByText('₦25,000')[0]).toBeInTheDocument();
    expect(screen.queryByText('₦20,000')).not.toBeInTheDocument();
    expect(screen.queryByText(/matched @/i)).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: /^negotiate$/i })
    ).not.toBeInTheDocument();
  });

  it('hides item and total negotiation for best-price cart lines', () => {
    vi.mocked(hasStorefrontPriceNegotiation).mockReturnValue(true);
    mockCartItems = [
      {
        id: 'p1',
        cartItemId: 'ci-1',
        name: 'Tecno Spark 50',
        price: 120000,
        quantity: 1,
        image: '/tecno.jpg',
        category: 'electronics',
        brand: 'Tecno',
      },
    ];

    render(<CartPage />);

    expect(
      screen.queryByRole('button', { name: /^negotiate$/i })
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: /bulk negotiate/i })
    ).not.toBeInTheDocument();
  });

  it('shows signed quiz voucher items as free gifts in the cart total', () => {
    mockCartItems = [
      {
        id: 'p1',
        cartItemId: 'ci-1',
        name: 'Paid Gadget',
        price: 25000,
        quantity: 1,
        image: '/gadget.jpg',
        category: 'electronics',
        brand: 'Brand',
      },
      {
        id: 'gift-1',
        cartItemId: 'gift-1::quiz',
        name: 'Quiz Gift',
        price: 205000,
        quantity: 1,
        image: '/gift.jpg',
        category: 'phones',
        brand: 'Tecno',
        quizAwardId: 'award-1',
        quizVoucherToken: 'signed-token',
      },
    ];

    render(<CartPage />);

    expect(screen.getByText('Quiz Gift')).toBeInTheDocument();
    expect(screen.getByText('Free gift')).toBeInTheDocument();
    expect(screen.getAllByText('₦25,000')[0]).toBeInTheDocument();
    expect(screen.queryByText('₦230,000')).not.toBeInTheDocument();
    expect(
      screen.getAllByRole('button', { name: /^negotiate$/i })
    ).toHaveLength(1);
    expect(
      screen.getByRole('button', { name: /bulk negotiate/i })
    ).toBeInTheDocument();
  });

  it('prioritizes only the first visible cart item image without relying on object identity', () => {
    mockCartItems = [
      {
        id: 'p1',
        cartItemId: 'ci-1',
        name: 'First Gadget',
        price: 25000,
        quantity: 1,
        image: '/first.jpg',
        category: 'electronics',
        brand: 'Brand',
      },
      {
        id: 'p2',
        cartItemId: 'ci-2',
        name: 'Second Gadget',
        price: 30000,
        quantity: 1,
        image: '/second.jpg',
        category: 'electronics',
        brand: 'Brand',
      },
    ];

    render(<CartPage />);

    const firstImg = screen.getByRole('img', { name: 'First Gadget' });
    const secondImg = screen.getByRole('img', { name: 'Second Gadget' });
    expect(firstImg).toHaveAttribute('loading', 'eager');
    expect(firstImg).toHaveAttribute('fetchpriority', 'high');
    expect(secondImg).toHaveAttribute('loading', 'lazy');
    expect(secondImg).not.toHaveAttribute('fetchpriority');
  });

  it('skips placeholder-only leading items and prioritizes the first real cart image', () => {
    mockCartItems = [
      {
        id: 'p1',
        cartItemId: 'ci-1',
        name: 'No Image Gadget',
        price: 25000,
        quantity: 1,
        image: '   ',
        category: 'electronics',
        brand: 'Brand',
      },
      {
        id: 'p2',
        cartItemId: 'ci-2',
        name: 'Real Image Gadget',
        price: 30000,
        quantity: 1,
        image: '/second.jpg',
        category: 'electronics',
        brand: 'Brand',
      },
    ];

    render(<CartPage />);

    const placeholderImg = screen.getByRole('img', { name: 'No Image Gadget' });
    const realImg = screen.getByRole('img', { name: 'Real Image Gadget' });
    expect(placeholderImg).toHaveAttribute('loading', 'lazy');
    expect(placeholderImg).not.toHaveAttribute('fetchpriority');
    expect(realImg).toHaveAttribute('loading', 'eager');
    expect(realImg).toHaveAttribute('fetchpriority', 'high');
  });

  it('skips explicit placeholder paths and prioritizes the first real cart image', () => {
    mockCartItems = [
      {
        id: 'p1',
        cartItemId: 'ci-1',
        name: 'PNG Placeholder Gadget',
        price: 25000,
        quantity: 1,
        image: '/placeholder.png',
        category: 'electronics',
        brand: 'Brand',
      },
      {
        id: 'p2',
        cartItemId: 'ci-2',
        name: 'SVG Placeholder Gadget',
        price: 27000,
        quantity: 1,
        image: '/placeholder.svg?v=1',
        category: 'electronics',
        brand: 'Brand',
      },
      {
        id: 'p3',
        cartItemId: 'ci-3',
        name: 'Real Image Gadget',
        price: 30000,
        quantity: 1,
        image: '/second.jpg',
        category: 'electronics',
        brand: 'Brand',
      },
    ];

    render(<CartPage />);

    const pngPlaceholder = screen.getByRole('img', {
      name: 'PNG Placeholder Gadget',
    });
    const svgPlaceholder = screen.getByRole('img', {
      name: 'SVG Placeholder Gadget',
    });
    const realImg = screen.getByRole('img', { name: 'Real Image Gadget' });
    expect(pngPlaceholder).toHaveAttribute('loading', 'lazy');
    expect(pngPlaceholder).not.toHaveAttribute('fetchpriority');
    expect(svgPlaceholder).toHaveAttribute('loading', 'lazy');
    expect(svgPlaceholder).not.toHaveAttribute('fetchpriority');
    expect(realImg).toHaveAttribute('loading', 'eager');
    expect(realImg).toHaveAttribute('fetchpriority', 'high');
  });
});
