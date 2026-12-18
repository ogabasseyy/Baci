/** @vitest-environment node */
import { renderToReadableStream } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import CartPage, { ResolvedCartPage } from './page';

const mocks = vi.hoisted(() => ({
  merchant: vi.fn(),
  domain: vi.fn(),
  suspendWrapper: null as Promise<void> | null,
}));
vi.mock('next/navigation', () => ({
  notFound: () => {
    throw new Error('not found');
  },
}));
vi.mock('@/lib/cached-data', () => ({
  getCachedMerchant: mocks.merchant,
  getCachedMerchantByDomain: mocks.domain,
}));
vi.mock('@/components/storefront/ogabassey/pages/cart-loading-shell', () => ({
  CartLoadingShell: () => (
    <header>
      <h1>Cart</h1>
      <p>Loading your cart…</p>
    </header>
  ),
}));
vi.mock('@/components/storefront/ogabassey/pages/cart-page-wrapper', () => ({
  CartPageWrapper: ({
    vatEnabled,
    vatRate,
  }: {
    vatEnabled: boolean;
    vatRate: number;
  }) => {
    if (mocks.suspendWrapper) {
      throw mocks.suspendWrapper;
    }
    return (
      <p>
        Cart VAT {String(vatEnabled)} {vatRate}
      </p>
    );
  },
}));

describe('cart route streaming', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.suspendWrapper = null;
    mocks.merchant.mockResolvedValue({
      id: 'merchant-1',
      slug: 'ogabassey',
      vat_registration_status: 'registered',
      vat_rate: 7.5,
    });
    mocks.domain.mockResolvedValue({
      id: 'merchant-1',
      slug: 'ogabassey',
      vat_registration_status: 'registered',
      vat_rate: 7.5,
    });
  });

  it('derives VAT settings from the cached merchant snapshot without extra queries', async () => {
    mocks.merchant.mockResolvedValue({
      id: 'merchant-1',
      slug: 'ogabassey',
      vat_registration_status: 'registered',
      vat_rate: 5,
    });
    const page = CartPage({ params: Promise.resolve({ slug: 'ogabassey' }) });
    const stream = await renderToReadableStream(<main>{page}</main>);
    await stream.allReady;
    const html = await new Response(stream).text();
    expect(html).toContain('Cart VAT');
    expect(html).toContain('true');
    expect(html).toContain('5');
  });

  it('disables VAT and preserves the default rate when merchant is not registered', async () => {
    mocks.merchant.mockResolvedValue({
      id: 'merchant-1',
      slug: 'ogabassey',
      vat_registration_status: 'not_registered',
      vat_rate: undefined,
    });
    const page = CartPage({ params: Promise.resolve({ slug: 'ogabassey' }) });
    const stream = await renderToReadableStream(<main>{page}</main>);
    await stream.allReady;
    const html = await new Response(stream).text();
    expect(html).toContain('Cart VAT');
    expect(html).toContain('false');
    expect(html).toContain('7.5');
  });

  it('streams CartLoadingShell before dynamic route params resolve', async () => {
    const params = Promise.withResolvers<{ slug: string }>();
    const stream = await renderToReadableStream(
      <main>{CartPage({ params: params.promise })}</main>,
      { bootstrapScripts: ['/test-client.js'] }
    );
    const reader = stream.getReader();
    const first = await reader.read();
    const firstHtml = new TextDecoder().decode(first.value);
    expect(firstHtml).toContain('Cart');
    expect(firstHtml).toContain('Loading your cart…');
    mocks.merchant.mockResolvedValue({
      id: 'merchant-1',
      slug: 'ogabassey',
      vat_registration_status: 'registered',
      vat_rate: 0,
    });
    params.resolve({ slug: 'ogabassey' });
    let rest = '';
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) break;
      rest += new TextDecoder().decode(chunk.value);
    }
    expect(rest).toContain('Cart VAT');
    expect(rest).toContain('true');
    expect(rest).toContain('0');
  });

  it('keeps CartPageWrapper inside a Suspense boundary backed by CartLoadingShell', async () => {
    const gate = Promise.withResolvers<void>();
    mocks.suspendWrapper = gate.promise;
    const page = await ResolvedCartPage({
      params: Promise.resolve({ slug: 'ogabassey' }),
    });
    expect(page).not.toBeNull();
    const stream = await renderToReadableStream(<main>{page}</main>, {
      bootstrapScripts: ['/test-client.js'],
    });
    const reader = stream.getReader();
    const first = await reader.read();
    const firstHtml = new TextDecoder().decode(first.value);
    expect(firstHtml).toContain('Cart');
    expect(firstHtml).toContain('Loading your cart…');

    mocks.suspendWrapper = null;
    gate.resolve();
    let rest = '';
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) break;
      rest += new TextDecoder().decode(chunk.value);
    }
    expect(rest).toContain('Cart VAT');
  });

  it('short-circuits unpublished stores server-side', async () => {
    mocks.merchant.mockResolvedValueOnce({
      id: 'merchant-1',
      is_published: false,
      slug: 'ogabassey',
    });

    const result = await ResolvedCartPage({
      params: Promise.resolve({ slug: 'ogabassey' }),
    });

    expect(result).toBeNull();
  });

  it('calls notFound for a missing merchant', async () => {
    mocks.merchant.mockResolvedValue(null);
    await expect(
      ResolvedCartPage({ params: Promise.resolve({ slug: 'missing' }) })
    ).rejects.toThrow('not found');
  });
});
