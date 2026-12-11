import { renderToReadableStream } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import GiftCardOrderPage from './page';

const rpc = vi.hoisted(() => vi.fn());
vi.mock('@/lib/supabase/server', () => ({
  createClient: () =>
    Promise.resolve({
      auth: {
        getUser: () => Promise.resolve({ data: { user: { id: 'buyer' } } }),
      },
      rpc,
    }),
}));
vi.mock('@/lib/cached-data', () => ({
  getRequestScopedMerchant: () =>
    Promise.resolve({ slug: 'ogabassey', custom_domain: 'ogabassey.com' }),
}));
vi.mock('next/link', () => ({
  default: ({
    href,
    children,
  }: {
    href: string;
    children: import('react').ReactNode;
  }) => <a href={href}>{children}</a>,
}));
vi.mock('next/headers', () => ({
  headers: () =>
    Promise.resolve(
      new Headers({ host: 'ogabassey.com', 'x-custom-domain': 'ogabassey.com' })
    ),
}));

it('shows the returned amount on the private order page', async () => {
  const orderId = '50000000-0000-4000-8000-000000000001';
  rpc.mockReturnValue({
    maybeSingle: () =>
      Promise.resolve({
        data: { product_id: '3633', amount_kobo: '75000', status: 'refunded' },
        error: null,
      }),
  });
  const stream = await renderToReadableStream(
    <GiftCardOrderPage
      params={Promise.resolve({ slug: 'ogabassey.com', orderId })}
    />
  );
  await stream.allReady;
  const html = await new Response(stream).text();
  expect(html).toContain('Refunded');
  expect(html).toContain('₦750.00');
  expect(html).toContain('was returned to your Ogabassey wallet');
  expect(rpc).toHaveBeenCalledWith('read_customer_gift_card_order', {
    p_id: orderId,
  });
});
