import { headers } from 'next/headers';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { getRequestScopedMerchant } from '@/lib/cached-data';
import { getGiftCardProductPath } from '@/lib/gift-cards/get-gift-card-product-path';
import { getGiftCardReplacement } from '@/lib/gift-cards/get-gift-card-replacement';
import { getGiftCardPilotConfig } from '@/lib/gift-cards/pilot-wallet-config';
import { getGiftCardPilotReviewConfig } from '@/lib/gift-cards/pilot-wallet-review-config';
import {
  getGiftCardPreviewCatalog,
  isGiftCardPreviewEnabled,
} from '@/lib/gift-cards/preview-catalog';
import { getGiftCardPreviewQuote } from '@/lib/gift-cards/preview-quote';
import { getGiftCardQuote } from '@/lib/gift-cards/quote';
import { isRetailWalletEnabled } from '@/lib/gift-cards/retail-wallet';
import { asRoute } from '@/lib/routes';
import { getStorefrontPathPrefix } from '@/lib/storefront-path-prefix';
import { isStorefrontUnpublished } from '@/lib/storefront-published';
import { createClient } from '@/lib/supabase/server';
import { GiftCardCatalogDetails } from './gift-card-catalog-details';
import { GiftCardProductLayout } from './gift-card-product-layout';
import type { GiftCardPageProps } from './gift-card-view';
import { MockGiftCardConfirmation } from './mock-gift-card-confirmation';
import { PilotWalletForm } from './pilot-wallet-form';

export async function GiftCardPreview({
  params,
  searchParams,
  replacementSlug,
}: GiftCardPageProps) {
  const [{ slug }, query] = await Promise.all([params, searchParams]);
  const merchant = await getRequestScopedMerchant(slug);
  if (isStorefrontUnpublished(merchant)) {
    return null;
  }
  if (!merchant || !isGiftCardPreviewEnabled(merchant.slug)) notFound();

  // Search selects a catalog item via selection. Only submitting the price
  // form (card) explicitly requests a preview. Wallet confirmation requotes.
  const card = Array.isArray(query.card) ? query.card[0] : query.card;
  const selection = Array.isArray(query.selection)
    ? query.selection[0]
    : query.selection;
  const replacement = replacementSlug
    ? getGiftCardReplacement(replacementSlug)
    : undefined;
  if (replacementSlug && !replacement) notFound();
  const catalog = replacement ? [replacement] : getGiftCardPreviewCatalog();
  const selected =
    replacement ?? catalog.find((item) => item.id === (card ?? selection));
  const requestedPrice = card !== undefined && card === selected?.id;
  const key = process.env.JUICYWAY_EXCHANGE_RATE_READ_KEY?.trim();
  const configuredMarkup = process.env.OGABASSEY_GIFT_CARD_PREVIEW_MARKUP_BPS;
  const markup = Number(configuredMarkup);
  const markupIsValid =
    !!configuredMarkup && Number.isSafeInteger(markup) && markup >= 0;
  const requestHeaders = await headers();
  const prefix = getStorefrontPathPrefix(requestHeaders, merchant);
  // The fixture path is disabled unless development mode and explicit opt-in are both active.
  const mockCheckout =
    process.env.NODE_ENV === 'development' &&
    process.env.OGABASSEY_GIFT_CARD_MOCK_CHECKOUT === 'true';
  const quote = mockCheckout
    ? (supplierUsdCents: number) =>
        getGiftCardQuote(supplierUsdCents, markup, 'mock-rate-key', async () =>
          Response.json({
            data: {
              symbol: 'USD-NGN',
              type: 'sell',
              locked: false,
              rate: 147999,
            },
          })
        )
    : (supplierUsdCents: number) =>
        getGiftCardPreviewQuote(supplierUsdCents, markup);
  // The live preview helper records a redacted diagnostic for quote failures.
  const total =
    requestedPrice && selected && (mockCheckout || key) && markupIsValid
      ? await quote(selected.usdCents).catch(() => null)
      : null;
  const testQuote =
    mockCheckout && total !== null && selected
      ? {
          id: crypto.randomUUID(),
          cardId: selected.id,
          totalKobo: total,
          expiresAt: Date.now() + 60_000,
        }
      : null;
  const paymentPilot = mockCheckout ? null : getGiftCardPilotConfig();
  const configuredPilot =
    paymentPilot ?? (mockCheckout ? null : getGiftCardPilotReviewConfig());
  const pilot =
    configuredPilot?.productId === selected?.id ? configuredPilot : null;
  const retail =
    !mockCheckout && !!selected && isRetailWalletEnabled(selected.id);
  const viewer =
    pilot || retail
      ? await createClient()
          .then((client) => client.auth.getUser())
          .then(({ data, error }) => (error ? null : data.user))
          .catch(() => null)
      : null;
  const pilotBuyer = !!pilot && viewer?.id === pilot.userId;
  const retailBuyer =
    retail && !!viewer?.email_confirmed_at && !viewer.is_anonymous;
  const showPilot = pilotBuyer && (!retailBuyer || !!paymentPilot);
  const showPreview = !replacement || (!showPilot && !retailBuyer);
  const checkout = (
    <>
      {catalog.length > 0 ? (
        showPreview && (
          <form
            action={asRoute(
              replacement
                ? `${prefix}${getGiftCardProductPath(replacement.id)}`
                : `${prefix}/gift-cards`
            )}
            method="get"
            className="space-y-3"
          >
            {replacement ? (
              <input type="hidden" name="card" value={replacement.id} />
            ) : (
              <>
                <label className="block font-medium" htmlFor="gift-card">
                  Gift card and denomination
                </label>
                <select
                  key={selected?.id ?? 'unselected'}
                  id="gift-card"
                  name="card"
                  defaultValue={selected?.id ?? ''}
                  required
                  className="block w-full rounded-md border bg-store-background p-3 text-store-background-text"
                >
                  <option value="" disabled>
                    Select a gift card
                  </option>
                  {catalog.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.brand} · United States · {`$${item.denomination}`}
                    </option>
                  ))}
                </select>
              </>
            )}
            {selection !== undefined && card === undefined && selected && (
              <p className="text-sm">
                Select Get current price to see the naira price.
              </p>
            )}
            <button
              type="submit"
              className="min-h-11 rounded-lg bg-store-primary px-5 py-3 font-semibold text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-store-primary"
            >
              Get current price
            </button>
          </form>
        )
      ) : (
        <p role="status">Gift cards are temporarily unavailable.</p>
      )}
      {showPilot && pilot && (
        <PilotWalletForm
          productId={pilot.productId}
          reviewOnly={!paymentPilot}
        />
      )}
      {retailBuyer && selected && !showPilot && (
        <PilotWalletForm key={selected.id} productId={selected.id} retail />
      )}
      {retail && selected && !viewer && (
        <Link
          className="inline-flex min-h-11 items-center underline"
          href={asRoute(
            `${prefix}/account/login?redirect=${encodeURIComponent(
              `${prefix}${getGiftCardProductPath(selected.id)}`
            )}`
          )}
        >
          Sign in to pay with your wallet
        </Link>
      )}
      {showPreview && card !== undefined && (
        <div role="status" className="rounded-md border p-4">
          {total === null || !selected ? (
            <p>
              We couldn’t quote that card. Choose an available card and try
              again.
            </p>
          ) : (
            <>
              <p className="text-xl font-semibold tabular-nums">
                {!replacement && (
                  <>
                    {selected.brand} · {`$${selected.denomination}`} ·{' '}
                  </>
                )}
                {new Intl.NumberFormat('en-NG', {
                  style: 'currency',
                  currency: 'NGN',
                }).format(total / 100)}
              </p>
              <p className="mt-1 text-sm">
                {testQuote
                  ? 'Test mode. This price uses a simulated exchange quote and expires in 60 seconds.'
                  : 'Price preview only. No payment is due.'}
              </p>
              {testQuote && (
                <MockGiftCardConfirmation
                  key={testQuote.id}
                  quote={testQuote}
                />
              )}
            </>
          )}
        </div>
      )}
    </>
  );

  if (!replacement) {
    return (
      <>
        <div id="gift-card-price" className="scroll-mt-28 space-y-5">
          <p>Preview US gift cards and check the current naira price.</p>
          {checkout}
        </div>
        {catalog.length > 0 && (
          <GiftCardCatalogDetails cards={catalog} prefix={prefix} />
        )}
      </>
    );
  }

  return (
    <GiftCardProductLayout
      brand={replacement.brand}
      denomination={replacement.denomination}
      image={replacement.image}
      catalogHref={`${prefix}/gift-cards`}
    >
      {checkout}
    </GiftCardProductLayout>
  );
}
