import Link from 'next/link';
import { redirect } from 'next/navigation';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { CopyButton } from '@/components/ui/copy-button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { STOREFRONT_FEED_ROUTES } from '@/config/storefront-feed-routes';
import { businessHubMarket } from '@/lib/business-hub-market';
import { getMerchantForUser } from '@/lib/merchant-server';
import { resolveMerchantCurrencyConfig } from '@/lib/resolve-merchant-currency';
import { asRoute } from '@/lib/routes';
import { buildStoreUrl } from '@/lib/store-url';
import { isStorefrontAgentDiscoveryAllowed } from '@/lib/storefront-brand-settings';

export default async function OpenAIProductsPage() {
  const { merchant } = await getMerchantForUser();
  if (!merchant) return redirect(asRoute('/login'));
  if (!merchant.slug)
    return <p>Set a storefront address to get your product feed.</p>;
  const origin =
    process.env.NODE_ENV === 'development'
      ? `http://${merchant.slug}.localhost:3000`
      : buildStoreUrl({
          slug: merchant.slug,
          custom_domain: merchant.custom_domain,
        });
  const feed = new URL(STOREFRONT_FEED_ROUTES.openaiBusinessHubGzip, origin);
  feed.searchParams.set('merchant_id', merchant.id);
  const url = feed.href;
  const market = businessHubMarket(merchant);
  const currency = resolveMerchantCurrencyConfig(merchant).code;
  return (
    <div className="max-w-3xl space-y-6">
      <Link
        className="text-sm underline"
        href={asRoute('/dashboard/integrations')}
      >
        Back to integrations
      </Link>
      <h1 className="text-3xl font-bold">ChatGPT Products</h1>
      <Card>
        <CardHeader>
          <CardTitle>Product feed</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <p>
            Your feed uses {currency}. Standard OpenAI uploads target the US.
            Confirm your market and currency with OpenAI before submitting.
          </p>
          {!isStorefrontAgentDiscoveryAllowed(merchant) ? (
            <p>
              Publish your storefront and enable agent discovery to make your
              feed available.
            </p>
          ) : !market ? (
            <p>Set your store country to preview your catalogue.</p>
          ) : market.enabled ? (
            <>
              <Label htmlFor="openai-url">Hosted URL</Label>
              <div className="flex gap-2">
                <Input id="openai-url" readOnly value={url} />
                <CopyButton value={url} label="Copy feed URL" />
              </div>
              <p className="text-sm text-muted-foreground">
                This public gzip-compressed JSONL file reflects eligible
                products from your storefront. Items need a brand, description,
                image and positive price.
              </p>
              <ol className="list-decimal space-y-2 pl-5">
                <li>
                  In ChatGPT Business Hub, open Products and choose Use a hosted
                  URL.
                </li>
                <li>
                  Paste the URL above and schedule daily downloads if available.
                </li>
                <li>
                  Review the import results and correct any rejected items in
                  Baci.
                </li>
              </ol>
            </>
          ) : (
            <div className="space-y-3">
              <p>
                Uploads are unavailable for this market and currency. This
                preview has product discovery disabled. Do not submit it to
                Business Hub.
              </p>
              <a className="underline" href={`${url}&preview=1`}>
                Preview catalogue (.jsonl.gz)
              </a>
            </div>
          )}
          <details>
            <summary className="cursor-pointer font-medium">
              Withdraw previously imported products
            </summary>
            <p className="mt-2">
              Pause scheduled imports in Business Hub. Submit an updated
              snapshot with the same item IDs and is_eligible_search set to
              false for the products you want to withdraw. Set is_ads_eligible
              to false too if you use ads.
            </p>
            <p className="mt-2">
              Check the import results and confirm those items are no longer
              eligible in Business Hub. Contact OpenAI support if you cannot
              confirm removal. Disabling the Baci feed alone only stops future
              downloads.
            </p>
          </details>
          <a
            className="underline"
            href="https://developers.openai.com/commerce/specs/feed"
          >
            OpenAI product feed requirements
          </a>
        </CardContent>
      </Card>
    </div>
  );
}
