import type { Metadata } from 'next';
import { headers } from 'next/headers';
import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { Suspense } from 'react';
import { getRequestScopedMerchant } from '@/lib/cached-data';
import { findPetrockRetailProduct } from '@/lib/gift-cards/petrock-retail-products';
import { readGiftCardVoucher } from '@/lib/gift-cards/voucher-evidence';
import { asRoute } from '@/lib/routes';
import { getStorefrontPathPrefix } from '@/lib/storefront-path-prefix';
import { createClient } from '@/lib/supabase/server';
import {
  giftCardOrderIdSchema,
  giftCardOrderSchema,
  giftCardVoucherEvidenceSchema,
} from '@/schemas/gift-card-order';
import { giftCardRedemption } from '../../gift-card-storefront-details';

export const metadata: Metadata = {
  title: 'Gift card order',
  robots: { index: false, follow: false },
};

async function GiftCardOrder({
  params,
}: {
  params: Promise<{ slug: string; orderId: string }>;
}) {
  const { slug, orderId } = await params;
  if (!giftCardOrderIdSchema.safeParse(orderId).success) notFound();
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
  const order = giftCardOrderSchema.safeParse(data);
  if (!order.success) notFound();

  let voucher: string | undefined;
  if (order.data.status === 'fulfilled') {
    const { data: evidence, error: evidenceError } = await supabase
      .rpc('read_customer_gift_card_voucher', { p_id: orderId })
      .maybeSingle();
    if (evidenceError) throw new Error('Could not load the gift-card voucher');
    const receipt = giftCardVoucherEvidenceSchema.safeParse(evidence);
    if (receipt.success) {
      voucher = readGiftCardVoucher(
        receipt.data.sealed_replay,
        orderId,
        process.env.GIFT_CARD_EVIDENCE_KEY_HEX
      );
    }
  }

  const offer = findPetrockRetailProduct(order.data.product_id);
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
      ) : voucher ? (
        <section aria-labelledby="voucher-heading">
          <h2 id="voucher-heading" className="text-lg font-semibold">
            Your gift card code
          </h2>
          <code className="block select-all break-all text-lg">{voucher}</code>
          {offer && (
            <a
              href={giftCardRedemption[offer.brand].link}
              className="underline"
              target="_blank"
              rel="noopener noreferrer"
            >
              Redemption instructions for your{' '}
              {giftCardRedemption[offer.brand].account}
            </a>
          )}
        </section>
      ) : order.data.status === 'fulfilled' ? (
        <p>
          We’re verifying your gift card code. Check this page again for an
          update.
        </p>
      ) : (
        <section aria-labelledby="processing-heading">
          <h2 id="processing-heading" className="text-lg font-semibold">
            Processing
          </h2>
          {order.data.created_at && (
            <p>
              Ordered{' '}
              <time dateTime={order.data.created_at}>
                {new Intl.DateTimeFormat('en-NG', {
                  dateStyle: 'medium',
                  timeStyle: 'short',
                  timeZone: 'Africa/Lagos',
                }).format(new Date(order.data.created_at))}
              </time>
            </p>
          )}
          <p>
            We’ll email you when your code is ready or if your order is
            refunded. You can check this page for updates.
          </p>
        </section>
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
