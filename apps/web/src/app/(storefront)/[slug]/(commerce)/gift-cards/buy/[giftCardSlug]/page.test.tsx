import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import ReplacementPage, { generateMetadata } from './page';

vi.mock('../../gift-card-view', () => ({ GiftCardView: () => null }));

function request(giftCardSlug: string) {
  return {
    params: Promise.resolve({ slug: 'ogabassey', giftCardSlug }),
    searchParams: Promise.resolve({ card: '3633' }),
  };
}

beforeEach(() => vi.stubEnv('OGABASSEY_GIFT_CARD_PREVIEW', 'true'));
afterEach(() => vi.unstubAllEnvs());

it('sets denomination-specific metadata for an enabled replacement', async () => {
  vi.stubEnv(
    'OGABASSEY_GIFT_CARD_PREVIEW_USD_CENTS',
    '{"3633":442,"2844":1027}'
  );
  await expect(
    generateMetadata(request('playstation-store-us-gift-card-4'))
  ).resolves.toEqual({
    title: 'PlayStation Store US $4 Digital Gift Card',
    robots: { index: false, follow: true },
  });
});

it('uses generic metadata for a disabled denomination or an unknown slug', async () => {
  vi.stubEnv('OGABASSEY_GIFT_CARD_PREVIEW_USD_CENTS', '{"2844":1027}');
  for (const slug of ['playstation-store-us-gift-card-4', 'unknown-card']) {
    await expect(generateMetadata(request(slug))).resolves.toEqual({
      title: 'Gift Cards',
      robots: { index: false, follow: true },
    });
  }
});

it('passes the storefront, replacement slug, and query to the gift-card view', async () => {
  const props = request('playstation-store-us-gift-card-4');
  const page = await ReplacementPage(props);

  expect(page.props.replacementSlug).toBe('playstation-store-us-gift-card-4');
  await expect(page.props.params).resolves.toEqual({ slug: 'ogabassey' });
  expect(page.props.searchParams).toBe(props.searchParams);
});

it.each([
  ['ogabassey', 'false'],
  ['another-store', 'true'],
])('uses generic metadata for %s when this storefront cannot show the preview', async (slug, enabled) => {
  vi.stubEnv('OGABASSEY_GIFT_CARD_PREVIEW', enabled);
  vi.stubEnv('OGABASSEY_GIFT_CARD_PREVIEW_USD_CENTS', '{"3633":442}');
  const props = request('playstation-store-us-gift-card-4');
  await expect(
    generateMetadata({
      ...props,
      params: Promise.resolve({
        slug,
        giftCardSlug: 'playstation-store-us-gift-card-4',
      }),
    })
  ).resolves.toMatchObject({ title: 'Gift Cards' });
});
