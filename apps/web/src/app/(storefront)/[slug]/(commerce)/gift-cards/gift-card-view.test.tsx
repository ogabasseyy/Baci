import { renderToReadableStream } from 'react-dom/server.edge';
import { expect, it, vi } from 'vitest';
import { GiftCardView } from './gift-card-view';

vi.mock('./gift-card-preview', () => ({
  GiftCardPreview: () => <p>Gift card content</p>,
}));

it.each([
  undefined,
  'playstation-store-us-gift-card-4',
])('leaves the heading to the replacement preview when a slug is present (%s)', async (replacementSlug) => {
  const stream = await renderToReadableStream(
    <GiftCardView
      params={Promise.resolve({ slug: 'ogabassey' })}
      searchParams={Promise.resolve({})}
      replacementSlug={replacementSlug}
    />
  );
  const html = await new Response(stream).text();
  expect(html).toContain('Gift card content');
  expect(html.includes('>Gift Cards</h1>')).toBe(replacementSlug === undefined);
});
