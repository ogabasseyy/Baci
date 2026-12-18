import type { ReactNode } from 'react';
import { renderToReadableStream } from 'react-dom/server.edge';
import { afterEach, expect, it, vi } from 'vitest';
import ReplacementPage from './buy/[giftCardSlug]/page';
import GiftCardPage from './page';

const { getGiftCardPreviewQuote, createClient } = vi.hoisted(() => ({
  getGiftCardPreviewQuote: vi.fn(),
  createClient: vi.fn(),
}));
vi.mock('next/link', () => ({
  default: ({ children, href }: { children: ReactNode; href: string }) => (
    <a href={href}>{children}</a>
  ),
}));
vi.mock('@/lib/storefront-product-lcp-image', () => ({
  getCachedStorefrontProductLcpImage: async () => null,
}));
vi.mock('next/headers', () => ({ headers: async () => new Headers() }));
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
    productId: '2844',
    denomination: 10,
  }),
}));
vi.mock('@/lib/gift-cards/pilot-wallet-review-config', () => ({
  getGiftCardPilotReviewConfig: () => null,
}));
vi.mock('@/lib/supabase/server', () => ({ createClient }));
vi.mock('./pilot-wallet-form', () => ({
  PilotWalletForm: () => <p>Pilot checkout</p>,
}));

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetAllMocks();
});

it('preselects a result from search without quoting or exposing the pilot on an auth outage', async () => {
  vi.stubEnv('OGABASSEY_GIFT_CARD_PREVIEW', 'true');
  vi.stubEnv('OGABASSEY_GIFT_CARD_PREVIEW_USD_CENTS', '{"2844":1028}');
  createClient.mockRejectedValue(new Error('auth offline'));
  const stream = await renderToReadableStream(
    <GiftCardPage
      params={Promise.resolve({ slug: 'ogabassey' })}
      searchParams={Promise.resolve({ selection: '2844' })}
    />
  );
  await stream.allReady;
  const html = await new Response(stream).text();

  expect(html).toContain('Select Get current price');
  expect(html).toContain('value="2844" selected=""');
  expect(html).not.toContain('Pilot checkout');
  expect(getGiftCardPreviewQuote).not.toHaveBeenCalled();
});

it('quotes the US $4 digital replacement on its own page without payment', async () => {
  vi.stubEnv('OGABASSEY_GIFT_CARD_PREVIEW', 'true');
  vi.stubEnv('OGABASSEY_GIFT_CARD_PREVIEW_USD_CENTS', '{"3633":442}');
  vi.stubEnv('OGABASSEY_GIFT_CARD_PREVIEW_MARKUP_BPS', '1000');
  vi.stubEnv('JUICYWAY_EXCHANGE_RATE_READ_KEY', 'fixture');
  getGiftCardPreviewQuote.mockResolvedValue(705024);
  const stream = await renderToReadableStream(
    await ReplacementPage({
      params: Promise.resolve({
        slug: 'ogabassey',
        giftCardSlug: 'playstation-store-us-gift-card-4',
      }),
      searchParams: Promise.resolve({ card: '3633' }),
    })
  );
  await stream.allReady;
  const html = await new Response(stream).text();

  expect(html).toContain('PlayStation Store US $4 Gift Card');
  expect(html).toContain('United States');
  expect(html).toContain('₦7,050.24');
  expect(html).toContain(
    '/ogabassey/gift-cards/buy/playstation-store-us-gift-card-4'
  );
  expect(html).not.toContain('Pilot checkout');
  expect(getGiftCardPreviewQuote).toHaveBeenCalledExactlyOnceWith(442, 1000);
});
