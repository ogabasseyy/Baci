import type { ComponentProps } from 'react';
import { Suspense } from 'react';
import { renderToReadableStream } from 'react-dom/server.edge';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { petrockRetailProducts } from '@/lib/gift-cards/petrock-retail-products';
import { GiftCardPreview } from './gift-card-preview';
import type { GiftCardPageProps } from './gift-card-view';

vi.mock('next/link', () => ({
  default: (props: ComponentProps<'a'>) => <a {...props} />,
}));

const {
  getGiftCardPreviewQuote,
  getUser,
  notFound,
  getGiftCardPilotConfig,
  getGiftCardPilotReviewConfig,
} = vi.hoisted(() => ({
  getGiftCardPreviewQuote: vi.fn(),
  getUser: vi.fn(),
  notFound: vi.fn(),
  getGiftCardPilotConfig: vi.fn(),
  getGiftCardPilotReviewConfig: vi.fn(),
}));
vi.mock('next/headers', () => ({ headers: async () => new Headers() }));
vi.mock('next/navigation', () => ({ notFound }));
vi.mock('@/lib/cached-data', () => ({
  getRequestScopedMerchant: async () => ({ id: 'store-1', slug: 'ogabassey' }),
}));
vi.mock('@/lib/storefront-path-prefix', () => ({
  getStorefrontPathPrefix: () => '/ogabassey',
}));
vi.mock('@/lib/gift-cards/preview-quote', () => ({ getGiftCardPreviewQuote }));
vi.mock('@/lib/gift-cards/pilot-wallet-config', () => ({
  getGiftCardPilotConfig,
}));
vi.mock('@/lib/gift-cards/pilot-wallet-review-config', () => ({
  getGiftCardPilotReviewConfig,
}));
vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({ auth: { getUser } }),
}));
const isRetailWalletEnabled = vi.hoisted(() => vi.fn());
vi.mock('@/lib/gift-cards/retail-wallet', () => ({ isRetailWalletEnabled }));
vi.mock('./pilot-wallet-form', () => ({
  PilotWalletForm: ({
    productId,
    reviewOnly,
  }: {
    productId: string;
    reviewOnly?: boolean;
  }) => (
    <div>
      {reviewOnly
        ? `Wallet review for ${productId}`
        : `Wallet checkout for ${productId}`}
    </div>
  ),
}));
vi.mock('./mock-gift-card-confirmation', () => ({
  MockGiftCardConfirmation: ({ quote }: { quote: { cardId: string } }) => (
    <div>{`Mock checkout for ${quote.cardId}`}</div>
  ),
}));

beforeEach(() => {
  getGiftCardPilotReviewConfig.mockReturnValue(null);
  getGiftCardPilotConfig.mockReturnValue({
    userId: 'fixture-user',
    productId: '3633',
  });
  vi.stubEnv('OGABASSEY_GIFT_CARD_PREVIEW', 'true');
  vi.stubEnv(
    'OGABASSEY_GIFT_CARD_PREVIEW_USD_CENTS',
    '{"3633":442,"2844":1027}'
  );
  vi.stubEnv('OGABASSEY_GIFT_CARD_PREVIEW_MARKUP_BPS', '1000');
  vi.stubEnv('JUICYWAY_EXCHANGE_RATE_READ_KEY', 'fixture');
  getUser.mockResolvedValue({
    data: { user: { id: 'fixture-user' } },
    error: null,
  });
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetAllMocks();
});

async function renderView(
  searchParams: Awaited<GiftCardPageProps['searchParams']> = {},
  replacementSlug?: string,
  onError?: (error: unknown) => void
) {
  const stream = await renderToReadableStream(
    <Suspense>
      <GiftCardPreview
        params={Promise.resolve({ slug: 'ogabassey' })}
        searchParams={Promise.resolve(searchParams)}
        replacementSlug={replacementSlug}
      />
    </Suspense>,
    { onError }
  );
  await stream.allReady;
  return new Response(stream).text();
}

it('shows an unavailable state for an empty catalog without requesting a quote', async () => {
  vi.stubEnv('OGABASSEY_GIFT_CARD_PREVIEW_USD_CENTS', '{}');
  const html = await renderView();
  expect(html).toContain('Gift cards are temporarily unavailable.');
  expect(html).not.toContain('Get current price');
  expect(getGiftCardPreviewQuote).not.toHaveBeenCalled();
  expect(getUser).not.toHaveBeenCalled();
});

it('returns not found for an unknown replacement before fetching a quote or session', async () => {
  const missing = new Error('test-not-found');
  notFound.mockImplementation(() => {
    throw missing;
  });
  const onError = vi.fn();
  await renderView({ card: '3633' }, 'missing-gift-card', onError);
  expect(notFound).toHaveBeenCalledOnce();
  expect(onError.mock.calls[0]?.[0]).toBe(missing);
  expect(getGiftCardPreviewQuote).not.toHaveBeenCalled();
  expect(getUser).not.toHaveBeenCalled();
});

it('offers a quote retry when the preview fails', async () => {
  getGiftCardPreviewQuote.mockRejectedValue(new Error('quote offline'));
  const html = await renderView({ card: '2844' });
  expect(html).toContain('Choose an available card and try');
  expect(html).not.toContain('Price preview only');
  expect(getGiftCardPreviewQuote).toHaveBeenCalledExactlyOnceWith(1027, 1000);
});

it('uses simulated pricing and hides the live wallet form in explicit development mock mode', async () => {
  vi.stubEnv('NODE_ENV', 'development');
  vi.stubEnv('OGABASSEY_GIFT_CARD_MOCK_CHECKOUT', 'true');
  const html = await renderView({ card: '3633' });
  expect(html).toContain(
    'Test mode. This price uses a simulated exchange quote'
  );
  expect(html).toContain('Mock checkout for 3633');
  expect(getGiftCardPreviewQuote).not.toHaveBeenCalled();
  expect(getUser).not.toHaveBeenCalled();
});

it('renders wallet checkout only for the configured product and signed-in pilot customer', async () => {
  vi.stubEnv('NODE_ENV', 'production');
  vi.stubEnv('OGABASSEY_GIFT_CARD_MOCK_CHECKOUT', 'true');
  expect(await renderView({ selection: '2844' })).not.toContain(
    'Wallet checkout'
  );
  expect(getUser).not.toHaveBeenCalled();
  expect(await renderView({ selection: '3633' })).toContain(
    'Wallet checkout for 3633'
  );
  getUser.mockResolvedValue({
    data: { user: { id: 'another-user' } },
    error: null,
  });
  expect(await renderView({ selection: '3633' })).not.toContain(
    'Wallet checkout'
  );
});

it('renders the US $10 artwork independently of the archived catalog product', async () => {
  const slug = 'playstation-store-us-gift-card-10';

  const html = await renderView({}, slug);

  expect(html).toContain('psn-us-10-08d444cceec8.webp');
  expect(html).toContain('alt="PlayStation Store US $10 Gift Card"');
  expect(html).toContain('Account region');
  expect(html).toContain('Get current price');
  expect(getGiftCardPreviewQuote).not.toHaveBeenCalled();
});

it('keeps the wallet as the primary checkout for an eligible signed-in buyer', async () => {
  const html = await renderView({}, 'playstation-store-us-gift-card-4');
  expect(html).toContain('Wallet checkout for 3633');
  expect(html).not.toContain('Get current price');
});

it('offers the US $10 wallet review to the configured account when payment is unavailable', async () => {
  const slug = 'playstation-store-us-gift-card-10';
  getGiftCardPilotConfig.mockReturnValue(null);
  getGiftCardPilotReviewConfig.mockReturnValue({
    userId: 'fixture-user',
    productId: '2844',
  });

  expect(await renderView({}, slug)).toContain('Wallet review for 2844');
  getUser.mockResolvedValue({
    data: { user: { id: 'someone-else' } },
    error: null,
  });
  expect(await renderView({}, slug)).not.toContain('Wallet review');
});

it('lists only configured digital cards with region and redemption details', async () => {
  vi.stubEnv(
    'OGABASSEY_GIFT_CARD_PREVIEW_USD_CENTS',
    '{"2844":1027,"2067":450,"1641":1100}'
  );
  const html = await renderView();
  expect(html).toContain('United States');
  expect(html).toContain('redeem.microsoft.com');
  expect(html).toContain('US $5 Xbox Live');
  expect(html).toContain(
    '/ogabassey/gift-cards?selection=2067#gift-card-price'
  );
  expect(html).toContain(
    '/ogabassey/gift-cards/buy/playstation-store-us-gift-card-10'
  );
  expect(html).not.toContain('Game Pass Ultimate');
  expect(html).not.toContain('Google Play');
  expect(getGiftCardPreviewQuote).not.toHaveBeenCalled();
});

it.each(
  petrockRetailProducts
)('shows wallet checkout for a signed-in $brand $denomination buyer', async ({
  id,
}) => {
  isRetailWalletEnabled.mockReturnValue(true);
  vi.stubEnv(
    'OGABASSEY_GIFT_CARD_PREVIEW_USD_CENTS',
    JSON.stringify({ [id]: 500 })
  );
  getGiftCardPilotConfig.mockReturnValue(null);
  getUser.mockResolvedValue({
    data: { user: { email_confirmed_at: 'verified' } },
    error: null,
  });
  const html = await renderView({ selection: id });
  expect(html).toContain(`Wallet checkout for ${id}`);
  expect(getGiftCardPreviewQuote).not.toHaveBeenCalled();
});

it('links an anonymous retail buyer back to the selected card after sign-in', async () => {
  isRetailWalletEnabled.mockReturnValue(true);
  vi.stubEnv('OGABASSEY_GIFT_CARD_PREVIEW_USD_CENTS', '{"2376":535}');
  getUser.mockResolvedValue({ data: { user: null }, error: null });
  const html = await renderView({ selection: '2376' });
  expect(html).toContain('Sign in to pay with your wallet');
  expect(html).toContain(
    'redirect=%2Fogabassey%2Fgift-cards%3Fselection%3D2376'
  );
  expect(html).not.toContain('Wallet checkout for');
});
