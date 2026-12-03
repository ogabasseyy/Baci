import { Suspense } from 'react';
import { renderToReadableStream } from 'react-dom/server.edge';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { GiftCardPreview } from './gift-card-preview';
import type { GiftCardPageProps } from './gift-card-view';

const { getGiftCardPreviewQuote, getUser, notFound } = vi.hoisted(() => ({
  getGiftCardPreviewQuote: vi.fn(),
  getUser: vi.fn(),
  notFound: vi.fn(),
}));
vi.mock('next/headers', () => ({ headers: async () => new Headers() }));
vi.mock('next/navigation', () => ({ notFound }));
vi.mock('@/lib/cached-data', () => ({
  getRequestScopedMerchant: async () => ({ slug: 'ogabassey' }),
}));
vi.mock('@/lib/storefront-path-prefix', () => ({
  getStorefrontPathPrefix: () => '/ogabassey',
}));
vi.mock('@/lib/gift-cards/preview-quote', () => ({ getGiftCardPreviewQuote }));
vi.mock('@/lib/gift-cards/pilot-wallet-config', () => ({
  getGiftCardPilotConfig: () => ({
    userId: 'fixture-user',
    productId: '3633',
    denomination: 4,
  }),
}));
vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({ auth: { getUser } }),
}));
vi.mock('./pilot-wallet-form', () => ({
  PilotWalletForm: ({ productId }: { productId: string }) => (
    <div>{`Wallet checkout for ${productId}`}</div>
  ),
}));
vi.mock('./mock-gift-card-confirmation', () => ({
  MockGiftCardConfirmation: ({ quote }: { quote: { cardId: string } }) => (
    <div>{`Mock checkout for ${quote.cardId}`}</div>
  ),
}));

beforeEach(() => {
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
