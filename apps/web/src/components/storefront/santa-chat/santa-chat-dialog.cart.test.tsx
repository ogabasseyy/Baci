import { SANTA_WISH_OFFER_MEDIA_TYPE } from '@baci/shared/lib/santa-wish-offer';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SANTA_MERCHANT_SLUG_HEADER } from '@/lib/agentic/santa-merchant-slug-header';
import { SantaChatDialog } from './santa-chat-dialog';

const cartMocks = vi.hoisted(() => ({
  addToCart: vi.fn(),
  applyNegotiatedPrice: vi.fn(),
  cart: [] as Array<{ cartItemId: string }>,
  setMerchantSlug: vi.fn(),
  sharedCartEnabled: false,
}));

const adoptedCarts = vi.hoisted(() => ({
  current: {} as Record<string, Array<{ cartItemId?: string; id?: string }>>,
}));

const merchantState = vi.hoisted(() => ({
  current: null as { slug?: string; payout_currency?: string | null } | null,
}));

vi.mock('@/hooks/use-merchant-client', () => ({
  useMerchantSafe: () =>
    merchantState.current ? { merchant: merchantState.current } : null,
}));

vi.mock('@/hooks/cart/merchant-cart-storage', () => ({
  getMerchantCartState: (slug: string | null | undefined) => ({
    cart: (slug ? adoptedCarts.current[slug] : undefined) ?? [],
    cartWideNegotiationActive: false,
  }),
}));

vi.mock('next/link', () => ({
  default: ({
    children,
    href,
    ...props
  }: {
    children: React.ReactNode;
    href: string;
  }) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));

vi.mock('next/image', () => ({
  default: ({ alt, src }: { alt: string; src: string }) => (
    <span aria-label={alt} data-src={src} role="img" />
  ),
}));

vi.mock('@/hooks/use-cart', () => ({
  useCart: () => ({
    addToCart: cartMocks.addToCart,
    applyNegotiatedPrice: cartMocks.applyNegotiatedPrice,
    cart: cartMocks.cart,
    cartCount: 0,
    merchantSlug: null,
    setMerchantSlug: cartMocks.setMerchantSlug,
    sharedCartEnabled: cartMocks.sharedCartEnabled,
  }),
}));

vi.mock('next/font/google', () => ({
  Mountains_of_Christmas: vi.fn(() => ({ className: 'mocked-font-class' })),
}));

vi.mock('./welcome-screen', () => ({
  WelcomeScreen: ({ onStart }: { onStart: () => void }) => (
    <button type="button" onClick={onStart}>
      Start chat
    </button>
  ),
}));

vi.mock('./chat-input', () => ({
  ChatInput: ({
    isLoading,
    onSendMessage,
  }: {
    isLoading: boolean;
    onSendMessage: (message: { content: string }) => void;
  }) => (
    <button
      type="button"
      disabled={isLoading}
      onClick={() => onSendMessage({ content: 'Please add my wishes' })}
    >
      Send wish
    </button>
  ),
}));

vi.mock('./chat-message', () => ({
  ChatMessage: ({
    message,
  }: {
    message: { role: 'user' | 'assistant'; content: string };
  }) => (
    <article aria-label={`${message.role} message`}>{message.content}</article>
  ),
}));

const productId = '11111111-1111-4111-8111-111111111111';
const quote = 'Santa’s price for Phone is ₦445,000.';

function verifiedOffer() {
  return {
    santaOfferId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    productId,
    slug: 'phone',
    name: 'Phone',
    catalogPrice: 450_000,
    grantedPrice: 445_000,
    currency: 'NGN',
    expiresAt: new Date(Date.now() + 60_000).toISOString(),
  };
}

function validLookupProduct(
  productTenant: string,
  lookup: Record<string, unknown> = {}
) {
  return {
    id: productId,
    merchant_id: productTenant,
    slug: 'phone',
    name: 'Phone',
    description: 'A phone',
    price: 450_000,
    max_discount_percentage: 2,
    image: 'https://img/phone.jpg',
    imageLarge: 'https://img/phone-large.jpg',
    imageHint: 'Phone',
    status: 'active',
    manage_stock: true,
    stock: 5,
    brand: 'Acme',
    sku: 'SKU-1',
    gtin: '',
    mpn: '',
    ...lookup,
  };
}

function startWish({
  tenant = 'winter-store',
  productTenant = tenant,
  offer = verifiedOffer(),
  lookup = {},
  currency = 'NGN',
  legacy = false,
  attested = true,
  followUpReply,
}: {
  tenant?: string;
  productTenant?: string;
  offer?: ReturnType<typeof verifiedOffer>;
  lookup?: Record<string, unknown>;
  currency?: string;
  legacy?: boolean;
  attested?: boolean;
  followUpReply?: { reply: string; offers: ReturnType<typeof verifiedOffer>[] };
} = {}) {
  let chatCalls = 0;
  const fetched = vi.fn(async (input: RequestInfo | URL) => {
    if (String(input) === '/api/chat/santa') {
      chatCalls += 1;
      const headers: Record<string, string> = attested
        ? { [SANTA_MERCHANT_SLUG_HEADER]: tenant }
        : {};
      if (chatCalls > 1 && followUpReply) {
        return Response.json(followUpReply, {
          headers: {
            ...headers,
            'Content-Type': SANTA_WISH_OFFER_MEDIA_TYPE,
          },
        });
      }
      return legacy
        ? new Response(
            'Santa offers Phone for ₦445,000!\nACTION:ADD_TO_CART|PRODUCT:Phone|PRICE:445000',
            { headers }
          )
        : Response.json(
            { reply: quote, offers: [offer] },
            {
              headers: {
                ...headers,
                'Content-Type': SANTA_WISH_OFFER_MEDIA_TYPE,
              },
            }
          );
    }
    if (String(input) === '/api/chat/santa/product') {
      return Response.json(
        {
          currency,
          product: validLookupProduct(productTenant, lookup),
        },
        { headers: { [SANTA_MERCHANT_SLUG_HEADER]: productTenant } }
      );
    }
    throw new Error(`Unexpected fetch URL: ${input}`);
  });
  vi.stubGlobal('fetch', fetched);

  render(<SantaChatDialog />);
  fireEvent.click(screen.getByRole('button', { name: 'Start chat' }));
  fireEvent.click(screen.getByRole('button', { name: 'Send wish' }));
  return fetched;
}

describe('SantaChatDialog verified cart offers', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    adoptedCarts.current = {};
    merchantState.current = null;
    cartMocks.sharedCartEnabled = false;
    window.HTMLElement.prototype.scrollIntoView = vi.fn();
    cartMocks.addToCart.mockReturnValue('applied');
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('does not render a hardcoded merchant attribution', () => {
    render(<SantaChatDialog />);
    expect(screen.queryByText('by Ogabassey')).not.toBeInTheDocument();
  });

  it('adopts the tenant and uses the offered price on the same cart add', async () => {
    const offer = verifiedOffer();
    const fetched = startWish({ offer });

    await waitFor(() =>
      expect(cartMocks.addToCart).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ id: productId }),
        1,
        { santaOffer: offer }
      )
    );
    expect(cartMocks.setMerchantSlug).toHaveBeenCalledBefore(
      cartMocks.addToCart
    );
    expect(fetched).toHaveBeenCalledWith(
      '/api/chat/santa/product',
      expect.objectContaining({
        body: JSON.stringify({
          name: 'Phone',
          productId,
          santaOfferId: offer.santaOfferId,
          catalogPrice: offer.catalogPrice,
          grantedPrice: offer.grantedPrice,
        }),
      })
    );
    expect(screen.getByText(quote)).toBeVisible();
    expect(
      screen.getByText('Check your cart for Santa’s price on Phone.')
    ).toBeVisible();
    expect(cartMocks.applyNegotiatedPrice).not.toHaveBeenCalled();
  });

  it('refuses a product with a different attested tenant', async () => {
    const consoleSpy = vi
      .spyOn(console, 'error')
      .mockImplementation(() => undefined);
    startWish({ productTenant: 'other-store' });

    await screen.findByText(
      'Open the resolved storefront before adding this wish'
    );
    expect(consoleSpy).toHaveBeenCalledWith(
      '[Santa Cart] Resolved tenant differs from storefront',
      expect.objectContaining({ expectedMerchantSlug: 'winter-store' })
    );
    expect(cartMocks.addToCart).not.toHaveBeenCalled();
    expect(cartMocks.setMerchantSlug).not.toHaveBeenCalledWith('other-store');
  });

  it('waits for the shared cart and reports price rejection', async () => {
    cartMocks.sharedCartEnabled = true;
    startWish();
    await screen.findByText('Checking Santa’s price in your cart…');
    expect(
      screen.queryByText('Check your cart for Santa’s price on Phone.')
    ).not.toBeInTheDocument();

    act(() => {
      const [, , options] = cartMocks.addToCart.mock.calls[0] ?? [];
      options.santaOffer.onSettled('rejected');
    });
    expect(
      screen.getByText(/Could not add Santa’s offer for Phone/)
    ).toBeVisible();
  });

  it.each([
    { cartItemId: productId },
    { id: productId },
  ])('leaves existing adopted units at their current price (%o)', async (line) => {
    adoptedCarts.current['winter-store'] = [line];
    startWish();

    await screen.findByText(/already in your cart/);
    expect(cartMocks.addToCart).not.toHaveBeenCalled();
    expect(cartMocks.applyNegotiatedPrice).not.toHaveBeenCalled();
  });

  it.each([
    { id: '22222222-2222-4222-8222-222222222222' },
    { slug: 'another-phone' },
    { price: 451_000 },
    { max_discount_percentage: 0 },
  ])('asks for a new offer when the catalog no longer matches (%o)', async (lookup) => {
    startWish({ lookup });

    await screen.findByText(/Ask Santa for a fresh price/);
    expect(cartMocks.addToCart).not.toHaveBeenCalled();
  });

  it('does not resolve a product for an expired offer', async () => {
    const fetched = startWish({
      offer: {
        ...verifiedOffer(),
        expiresAt: new Date(Date.now() - 1000).toISOString(),
      },
    });

    await screen.findByText(/Ask Santa for a fresh price/);
    expect(fetched).toHaveBeenCalledTimes(1);
    expect(cartMocks.addToCart).not.toHaveBeenCalled();
  });

  it('refuses a catalog lookup priced in a different currency', async () => {
    startWish({ currency: 'USD' });

    await screen.findByText(/Ask Santa for a fresh price/);
    expect(cartMocks.addToCart).not.toHaveBeenCalled();
  });

  it('refuses a structured offer without an attested tenant', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const fetched = startWish({ attested: false });

    await screen.findByText(/a bit of a snowstorm/);
    expect(fetched).toHaveBeenCalledTimes(1);
    expect(cartMocks.addToCart).not.toHaveBeenCalled();
  });

  it('replaces a legacy quote with a retry notice and never executes its directives', async () => {
    const fetched = startWish({ legacy: true });

    await screen.findByText(/couldn’t verify an offer/);
    expect(screen.queryByText(/₦445,000/)).not.toBeInTheDocument();
    expect(screen.queryByText(/ACTION:ADD_TO_CART/)).not.toBeInTheDocument();
    expect(fetched).toHaveBeenCalledTimes(1);
    expect(cartMocks.addToCart).not.toHaveBeenCalled();
  });

  it.each([
    { price: '450000' },
    { status: undefined },
  ])('rejects malformed product lookup payloads (%o) without adding to cart', async (lookup) => {
    startWish({ lookup });

    await screen.findByText(/Ask Santa for a fresh price/);
    expect(cartMocks.addToCart).not.toHaveBeenCalled();
  });

  it.each([
    ['rejected', /Could not add Santa’s offer for Phone/],
    ['applied', 'Check your cart for Santa’s price on Phone.'],
  ] as const)('keeps showing the %s settlement notification after sending a second chat message', async (outcome, expectedNotice) => {
    cartMocks.sharedCartEnabled = true;
    startWish({
      followUpReply: { reply: 'Anything else?', offers: [] },
    });

    await screen.findByText('Checking Santa’s price in your cart…');
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Send wish' })).toBeEnabled()
    );

    // Sending another message aborts the previous chat request controller;
    // the in-flight Santa cart settlement callback must still notify.
    fireEvent.click(screen.getByRole('button', { name: 'Send wish' }));
    await screen.findByText('Anything else?');

    act(() => {
      const [, , options] = cartMocks.addToCart.mock.calls[0] ?? [];
      options.santaOffer.onSettled(outcome);
    });
    expect(screen.getByText(expectedNotice)).toBeVisible();
  });

  it('normalizes lowercase merchant payout_currency before adding a valid Santa offer', async () => {
    merchantState.current = { slug: 'winter-store', payout_currency: 'ngn' };
    const offer = verifiedOffer();
    startWish({ offer });

    await waitFor(() =>
      expect(cartMocks.addToCart).toHaveBeenCalledWith(
        expect.objectContaining({ id: productId }),
        1,
        { santaOffer: offer }
      )
    );
    expect(
      screen.getByText('Check your cart for Santa’s price on Phone.')
    ).toBeVisible();
  });
});
