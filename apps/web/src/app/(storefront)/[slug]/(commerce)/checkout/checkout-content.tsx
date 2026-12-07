import { notFound } from 'next/navigation';
import { CheckoutThemeProvider } from '@/components/checkout-theme-provider';
import { CheckoutCartCapacityGate } from '@/components/storefront/ogabassey/pages/checkout/components/CheckoutCartCapacityGate';
import { CheckoutPage as OgabasseyCheckoutPage } from '@/components/storefront/ogabassey/pages/checkout-page';
import {
  getCachedMerchant,
  getCachedMerchantByDomain,
} from '@/lib/cached-data';
import { getBrowserBankCardOffers } from '@/lib/checkout/get-browser-bank-card-offers';
import { loadPublishedExperience } from '@/lib/experience/published-manifest';
import { selectTrustedExperienceCheckout } from '@/lib/experience/route-data-revision';
import { isStorefrontUnpublished } from '@/lib/storefront-published';
import { isDomainIdentifier } from '@/lib/validation';
import { oxygenCheckoutOrderSchema } from '@/schemas/oxygen-checkout-order';
import { CheckoutMerchantShell } from './checkout-merchant-shell';

export async function CheckoutContent({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams?: Promise<{ oxygenOrderId?: string }>;
}) {
  const { slug } = await params;

  const merchant = isDomainIdentifier(slug)
    ? await getCachedMerchantByDomain(slug)
    : await getCachedMerchant(slug);

  if (!merchant) {
    notFound();
  }

  if (isStorefrontUnpublished(merchant)) {
    return null;
  }

  const query = await searchParams;
  const oxygenOrderId = query?.oxygenOrderId;
  if (
    oxygenOrderId &&
    !oxygenCheckoutOrderSchema.shape.id.safeParse(oxygenOrderId).success
  )
    notFound();

  // Resume the existing order before choosing a fresh-checkout template.
  if (oxygenOrderId) {
    const [{ OxygenOrderConfirmationRedirect }, { OxygenStorefrontCheckout }] =
      await Promise.all([
        import('@/components/payments/oxygen/OxygenOrderConfirmationRedirect'),
        import('@/components/payments/oxygen/OxygenStorefrontCheckout'),
      ]);

    return (
      <CheckoutMerchantShell merchant={merchant} storeSlug={slug}>
        <CheckoutThemeProvider>
          <OxygenOrderConfirmationRedirect
            orderId={oxygenOrderId}
            merchantId={merchant.id}
            merchantSlug={merchant.slug}
          >
            <OxygenStorefrontCheckout
              orderId={oxygenOrderId}
              merchantId={merchant.id}
              merchantSlug={merchant.slug}
            />
          </OxygenOrderConfirmationRedirect>
        </CheckoutThemeProvider>
      </CheckoutMerchantShell>
    );
  }

  let experience: Awaited<ReturnType<typeof loadPublishedExperience>> = null;
  // Only the legacy demo template needs a manifest to select its checkout.
  // Native templates always use the commerce engine, even with an experience.
  if (merchant.template_id === 'new-template') {
    try {
      experience = await loadPublishedExperience(merchant);
    } catch {
      /* Native checkout remains available. */
    }
  }
  if (selectTrustedExperienceCheckout(merchant, experience) === 'legacy-demo') {
    const { CheckoutPage: NewTemplateCheckoutPage } = await import(
      '@/components/storefront/new-template/checkout-page'
    );

    return (
      <CheckoutMerchantShell merchant={merchant} storeSlug={slug}>
        <CheckoutThemeProvider>
          <CheckoutCartCapacityGate
            cartHref={isDomainIdentifier(slug) ? '/cart' : `/${slug}/cart`}
          >
            <NewTemplateCheckoutPage />
          </CheckoutCartCapacityGate>
        </CheckoutThemeProvider>
      </CheckoutMerchantShell>
    );
  }

  // Ogabassey Template (or any template that doesn't have a custom checkout)
  // Default to ogabassey checkout as it's the fully functional implementation
  return (
    <CheckoutMerchantShell merchant={merchant} storeSlug={slug}>
      <CheckoutThemeProvider>
        <OgabasseyCheckoutPage
          bankCardOffers={getBrowserBankCardOffers(merchant.id)}
        />
      </CheckoutThemeProvider>
    </CheckoutMerchantShell>
  );
}
