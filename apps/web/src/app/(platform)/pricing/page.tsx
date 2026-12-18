import { Check, Sparkles } from 'lucide-react';
import type { Metadata } from 'next';
import Link from 'next/link';
import { PricingComparisonTable } from '@/app/(platform)/pricing/pricing-comparison-table';
import { PRICING_PLANS } from '@/app/(platform)/pricing/pricing-data';
import AppBody from '@/components/app-body';
import { PlatformFooter } from '@/components/platform/footer';
import { PlatformHeader } from '@/components/platform/header';
import { JsonLd } from '@/components/seo/json-ld';
import { Button } from '@/components/ui/button';
import { PLATFORM_CONFIG } from '@/config/platform';
import { PLATFORM_AVAILABILITY_NOTE } from '@/config/platform-features';

const PRICING_ORIGIN = 'https://usebaci.com';
const PRICING_TITLE = 'Pricing - Baci';
const PRICING_DESCRIPTION =
  'Simple, transparent NGN pricing for your online store—start free and unlock custom domains, Jumia sync, ad CAPI, and multi-staff teams as you grow.';

export const metadata: Metadata = {
  title: PRICING_TITLE,
  description: PRICING_DESCRIPTION,
  alternates: {
    canonical: `${PRICING_ORIGIN}/pricing`,
  },
  openGraph: {
    title: PRICING_TITLE,
    description: PRICING_DESCRIPTION,
    url: `${PRICING_ORIGIN}/pricing`,
    siteName: PLATFORM_CONFIG.name,
    type: 'website',
    images: [
      {
        url: '/opengraph-image',
        width: 1200,
        height: 630,
        alt: PRICING_TITLE,
      },
    ],
  },
  twitter: {
    card: 'summary_large_image',
    title: PRICING_TITLE,
    description: PRICING_DESCRIPTION,
    images: ['/opengraph-image'],
  },
};

export default function PricingPage() {
  return (
    <AppBody>
      <div className="flex flex-col min-h-screen bg-background font-sans selection:bg-accent/30">
        <JsonLd
          data={{
            '@context': 'https://schema.org',
            '@type': 'BreadcrumbList',
            itemListElement: [
              {
                '@type': 'ListItem',
                position: 1,
                name: 'Home',
                item: PRICING_ORIGIN,
              },
              {
                '@type': 'ListItem',
                position: 2,
                name: 'Pricing',
                item: `${PRICING_ORIGIN}/pricing`,
              },
            ],
          }}
        />
        <PlatformHeader />
        <main id="main-content" className="flex-1 pt-24 pb-20">
          <section className="container px-4 md:px-6">
            <div className="text-center mb-16 max-w-3xl mx-auto">
              <div className="inline-flex items-center gap-2 px-4 py-2 bg-accent/10 rounded-full text-accent-foreground text-sm font-medium mb-6">
                <Sparkles className="size-4" aria-hidden="true" />
                <span>Simple Pricing</span>
              </div>
              <h1 className="text-4xl md:text-6xl font-bold tracking-tight mb-6 text-primary dark:text-white">
                Choose the perfect plan for your business
              </h1>
              <p className="text-xl text-muted-foreground">
                Start for free, upgrade as you grow. No hidden fees.
              </p>
              <p className="mt-3 text-sm text-muted-foreground">
                {PLATFORM_AVAILABILITY_NOTE}
              </p>
            </div>

            <div className="grid md:grid-cols-3 gap-8 max-w-6xl mx-auto">
              {PRICING_PLANS.map((plan) => (
                <article
                  key={plan.name}
                  className={`relative p-8 rounded-2xl border ${
                    plan.popular
                      ? 'border-primary shadow-lg shadow-primary/10 bg-card'
                      : 'border-border bg-card/50'
                  } flex flex-col`}
                >
                  {plan.popular && (
                    <div className="absolute -top-4 left-1/2 -translate-x-1/2 bg-primary text-primary-foreground px-4 py-1 rounded-full text-sm font-medium">
                      Most Popular
                    </div>
                  )}
                  <div className="mb-8">
                    <h2 className="text-2xl font-bold mb-2">{plan.name}</h2>
                    <div className="flex items-baseline gap-1 mb-4">
                      <span className="text-4xl font-bold">{plan.price}</span>
                      {plan.period && (
                        <span className="text-muted-foreground">
                          {plan.period}
                        </span>
                      )}
                    </div>
                    <p className="text-muted-foreground">{plan.description}</p>
                  </div>
                  <ul className="space-y-3.5 mb-8 flex-1">
                    {plan.features.map((feature) => (
                      <li key={feature} className="flex items-start gap-3">
                        <div className="size-5 mt-0.5 rounded-full bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 flex items-center justify-center shrink-0">
                          <Check className="size-3.5" aria-hidden="true" />
                        </div>
                        <span className="text-sm leading-snug">{feature}</span>
                      </li>
                    ))}
                  </ul>
                  <Button
                    asChild
                    variant={plan.variant}
                    size="lg"
                    className="w-full"
                  >
                    <Link href={plan.href}>{plan.cta}</Link>
                  </Button>
                </article>
              ))}
            </div>
          </section>

          <PricingComparisonTable />
        </main>
        <PlatformFooter />
      </div>
    </AppBody>
  );
}
