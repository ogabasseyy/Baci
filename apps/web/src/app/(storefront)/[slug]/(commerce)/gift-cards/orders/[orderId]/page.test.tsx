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

it.each([
  'processing',
  'fulfilled',
] as const)('shows a code only after fulfillment (%s)', async (status) => {
  const key = 'a'.repeat(64);
  const orderId = '50000000-0000-4000-8000-000000000001';
  const voucher = 'FAKE0CODE123';
  const { sealGiftCardReplay } = await import(
    '@/lib/gift-cards/voucher-evidence'
  );
  const sealed = sealGiftCardReplay(`${voucher}\n SN`, orderId, key);
  vi.stubEnv('GIFT_CARD_EVIDENCE_KEY_HEX', key);
  try {
    rpc.mockClear();
    rpc.mockImplementation((name) => ({
      maybeSingle: async () => ({
        data:
          name === 'read_customer_gift_card_voucher'
            ? { sealed_replay: sealed }
            : {
                product_id: '2844',
                amount_kobo: '1673573',
                status,
                created_at: '2026-12-12T01:17:42+00:00',
              },
        error: null,
      }),
    }));
    const stream = await renderToReadableStream(
      <GiftCardOrderPage
        params={Promise.resolve({ slug: 'ogabassey.com', orderId })}
      />
    );
    await stream.allReady;
    const html = await new Response(stream).text();

    expect(html.includes(voucher)).toBe(status === 'fulfilled');
    expect(html).not.toContain(sealed);
    if (status === 'processing') {
      expect(html).toContain('2026-12-12T01:17:42+00:00');
      expect(html).toContain('email you when your code is ready');
    }
    expect(
      rpc.mock.calls.some(
        ([name]) => name === 'read_customer_gift_card_voucher'
      )
    ).toBe(status === 'fulfilled');
  } finally {
    vi.unstubAllEnvs();
  }
});
