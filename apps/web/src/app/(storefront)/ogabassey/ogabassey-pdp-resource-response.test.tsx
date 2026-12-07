// @vitest-environment node
import { renderToReadableStream } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { OGABASSEY_CDN_ORIGIN } from '@/components/storefront/ogabassey/config/storefront-origins';
import { OgabasseyPdpProductResourceHints } from './ogabassey-pdp-product-resource-hints';

vi.mock('server-only', () => ({}));
vi.unmock('next/image');

async function renderHints(src: string, omitCdnPreconnect = false) {
  let link = '';
  const stream = await renderToReadableStream(
    <OgabasseyPdpProductResourceHints
      src={src}
      omitCdnPreconnect={omitCdnPreconnect}
    />,
    {
      onHeaders(headers) {
        link = headers.get('Link') ?? '';
      },
    }
  );
  return { link, html: await new Response(stream).text() };
}

describe('product image hints in streamed response headers', () => {
  it('can open the CDN connection before the responsive picture is parsed on non-edge hosts', async () => {
    const { link, html } = await renderHints(
      `${OGABASSEY_CDN_ORIGIN}/core-assets/products/phone.avif`
    );
    expect(link).toContain(`<${OGABASSEY_CDN_ORIGIN}>; rel=preconnect`);
    expect(link).not.toContain('rel=preload');
    expect(html).toContain('imageSrcSet=');
    expect(html).toContain('type="image/avif"');
  });

  it('streams the responsive preload without emitting a duplicate CDN preconnect header when edge covers it', async () => {
    const { link, html } = await renderHints(
      `${OGABASSEY_CDN_ORIGIN}/core-assets/products/phone.avif`,
      true
    );
    expect(link).not.toContain('rel=preconnect');
    expect(link).not.toContain('rel=preload');
    expect(html).toContain('imageSrcSet=');
    expect(html).toContain('type="image/avif"');
  });

  it('keeps a product with an external image from opening the storefront CDN', async () => {
    const { link } = await renderHints('https://images.example.org/phone.png');
    expect(link).not.toContain(OGABASSEY_CDN_ORIGIN);
  });
});
