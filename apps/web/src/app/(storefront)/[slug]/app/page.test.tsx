import { render, screen } from '@testing-library/react';
import type { ReactElement } from 'react';
import { beforeEach, expect, it, vi } from 'vitest';
import { OGABASSEY_MERCHANT_ID, OGABASSEY_URL } from '@/config/ogabassey';
import AppPage, { generateMetadata } from './page';

const mocks = vi.hoisted(() => ({
  headers: vi.fn(),
  merchant: vi.fn(),
  category: vi.fn(),
  categoryMetadata: vi.fn(),
}));
vi.mock('next/headers', () => ({ headers: mocks.headers }));
vi.mock('next/navigation', () => ({
  redirect: (url: string) => {
    throw new Error(url);
  },
}));
vi.mock('@/lib/cached-data', () => ({
  getRequestScopedMerchant: mocks.merchant,
}));
vi.mock('../(catalog)/(listing)/[category]/page', () => ({
  default: mocks.category,
  generateMetadata: mocks.categoryMetadata,
}));
const props = {
  params: Promise.resolve({ slug: 'ogabassey.com' }),
  searchParams: Promise.resolve({ filter: 'new' }),
};
async function show(ua: string) {
  mocks.headers.mockResolvedValue(new Headers({ 'user-agent': ua }));
  const runtime = AppPage(props).props.children as ReactElement<
    typeof props,
    (input: typeof props) => Promise<ReactElement>
  >;
  render(await runtime.type(runtime.props));
}
beforeEach(() => {
  vi.resetAllMocks();
  mocks.merchant.mockResolvedValue({
    id: OGABASSEY_MERCHANT_ID,
    is_published: true,
  });
});
it.each([
  ['iPhone', 'https://apps.apple.com/app/id6472735367'],
  ['iPad', 'https://apps.apple.com/app/id6472735367'],
  [
    'Linux; Android 15',
    'https://play.google.com/store/apps/details?id=com.ogabassey.store',
  ],
])('redirects %s to its listing', async (ua, url) => {
  await expect(show(`Mozilla/5.0 (${ua})`)).rejects.toThrow(url);
});
it.each([
  'Macintosh',
  '',
])('offers both badges and a QR code for %s', async (ua) => {
  await show(ua);
  expect(screen.getByRole('link', { name: /app store/i })).toHaveAttribute(
    'href',
    'https://apps.apple.com/app/id6472735367'
  );
  expect(screen.getByRole('link', { name: /google play/i })).toHaveAttribute(
    'href',
    'https://play.google.com/store/apps/details?id=com.ogabassey.store'
  );
  expect(
    screen.getByRole('img', { name: /scan/i }).getAttribute('src')
  ).toMatch(/^data:image\/png/);
  expect((await generateMetadata(props)).alternates?.canonical).toBe(
    `${OGABASSEY_URL}/app`
  );
});
it.each([
  { id: 'another', is_published: true },
  { id: OGABASSEY_MERCHANT_ID, is_published: false },
  null,
])('preserves category routing for %o', async (merchant) => {
  mocks.merchant.mockResolvedValue(merchant);
  mocks.category.mockReturnValue(<div>Category</div>);
  mocks.categoryMetadata.mockResolvedValue({ title: 'Category' });
  await show('Android');
  expect(await mocks.category.mock.calls[0][0].params).toEqual({
    slug: 'ogabassey.com',
    category: 'app',
  });
  expect(await generateMetadata(props)).toEqual({ title: 'Category' });
  expect(screen.queryByRole('link')).toBeNull();
});
