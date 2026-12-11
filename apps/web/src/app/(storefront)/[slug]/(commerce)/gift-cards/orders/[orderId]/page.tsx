import type { Metadata } from 'next';
import { headers } from 'next/headers';
import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { Suspense } from 'react';
import { z } from 'zod';
import { getRequestScopedMerchant } from '@/lib/cached-data';
import { getPilotGiftCardOffer } from '@/lib/gift-cards/get-pilot-gift-card-offer';
import { asRoute } from '@/lib/routes';
import { getStorefrontPathPrefix } from '@/lib/storefront-path-prefix';
import { createClient } from '@/lib/supabase/server';

export const metadata: Metadata = {
  title: 'Gift card order',
  robots: { index: false, follow: false },
};

const orderSchema = z.object({
  product_id: z.string(),
  amount_kobo: z.coerce.number().int().positive(),
  status: z.enum(['processing', 'refunded', 'fulfilled']),
});

async function GiftCardOrder({
  params,
}: {
  params: Promise<{ slug: string; orderId: string }>;
}) {
  const { slug, orderId } = await params;
  if (!z.uuid().safeParse(orderId).success) notFound();
  const merchant = await getRequestScopedMerchant(slug);
  if (merchant?.slug !== 'ogabassey') notFound();

  const supabase = await createClient();
  const { data: viewer, error: authError } = await supabase.auth.getUser();
  const basePath = getStorefrontPathPrefix(await headers(), merchant);
  if (authError || !viewer.user) {
    const returnTo = `${basePath}/gift-cards/orders/${orderId}`;
    redirect(
      asRoute(
        `${basePath}/account/login?redirect=${encodeURIComponent(returnTo)}`
      )
    );
  }

  const { data, error } = await supabase
    .rpc('read_customer_gift_card_order', { p_id: orderId })
    .maybeSingle();
  if (error) throw new Error('Could not load the gift-card order');
  const order = orderSchema.safeParse(data);
  if (!order.success) notFound();

  const offer = getPilotGiftCardOffer(order.data.product_id);
  const amount = new Intl.NumberFormat('en-NG', {
    style: 'currency',
    currency: 'NGN',
  }).format(order.data.amount_kobo / 100);
  return (
    <main className="mx-auto max-w-lg space-y-4 px-5 py-10">
      <h1 className="text-2xl font-semibold">
        {offer ? `PlayStation US $${offer.denomination}` : 'Gift card order'}
      </h1>
      <p className="break-all text-sm">Order reference {orderId}</p>
      {order.data.status === 'refunded' ? (
        <>
          <h2 className="text-lg font-semibold">Refunded</h2>
          <p>{amount} was returned to your Ogabassey wallet.</p>
          <Link className="underline" href={asRoute(`${basePath}/wallet`)}>
            View wallet
          </Link>
        </>
      ) : (
        <p>
          {order.data.status === 'fulfilled'
            ? 'Order completed.'
            : 'Your gift card order is being processed.'}
        </p>
      )}
    </main>
  );
}

export default function GiftCardOrderPage(props: {
  params: Promise<{ slug: string; orderId: string }>;
}) {
  return (
    <Suspense fallback={<p role="status">Loading your gift card order…</p>}>
      <GiftCardOrder {...props} />
    </Suspense>
  );
}
