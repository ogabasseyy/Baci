import { CheckCircle2 } from 'lucide-react';
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import AppBody from '@/components/app-body';
import { PlatformFooter } from '@/components/platform/footer';
import { PlatformHeader } from '@/components/platform/header';
import { PlatformLandingStoreCta } from '@/components/platform/platform-landing-store-cta';
import { JsonLd } from '@/components/seo/json-ld';
import { PLATFORM_COMPARISON_PAGES } from '@/config/platform-comparison-pages';
import {
  getPlatformVerticalPage,
  PLATFORM_VERTICAL_PAGES,
} from '@/config/platform-vertical-pages';
import { asRoute } from '@/lib/routes';
import { generateBreadcrumbSchema, generateFAQSchema } from '@/lib/seo-utils';

const SITE_URL = 'https://usebaci.com';

interface PageProps {
  params: Promise<{ vertical: string }>;
}

export function generateStaticParams() {
  return PLATFORM_VERTICAL_PAGES.map((page) => ({ vertical: page.slug }));
}

export async function generateMetadata({
  params,
}: PageProps): Promise<Metadata> {
  const { vertical } = await params;
  const page = getPlatformVerticalPage(vertical);
  if (!page) {
    return { title: 'Page Not Found | Baci' };
  }
  const url = `${SITE_URL}/for/${page.slug}`;
  return {
    title: page.metaTitle,
    description: page.metaDescription,
    alternates: { canonical: url },
    openGraph: {
      title: page.metaTitle,
      description: page.metaDescription,
      url,
      type: 'website',
    },
  };
}

export default async function PlatformVerticalLandingPage({
  params,
}: PageProps) {
  const { vertical } = await params;
  const page = getPlatformVerticalPage(vertical);
  if (!page) {
    notFound();
  }

  const pageUrl = `${SITE_URL}/for/${page.slug}`;
  const breadcrumbSchema = generateBreadcrumbSchema([
    { name: 'Baci', url: SITE_URL },
    { name: page.shortLabel, url: pageUrl },
  ]);
  const faqSchema = generateFAQSchema([...page.faqs]);
  const relatedVerticals = PLATFORM_VERTICAL_PAGES.filter(
    (item) => item.slug !== page.slug
  );

  return (
    <AppBody>
      <div className="flex min-h-screen flex-col bg-background font-sans">
        <JsonLd data={breadcrumbSchema} />
        <JsonLd data={faqSchema} />
        <PlatformHeader />

        <main className="flex-1 pb-20 pt-28">
          <section className="container mx-auto max-w-5xl px-4 md:px-6">
            <p className="mb-3 text-xs font-semibold uppercase tracking-wide text-primary">
              {page.heroEyebrow}
            </p>
            <h1 className="max-w-3xl text-3xl font-bold tracking-tight text-foreground sm:text-5xl">
              {page.heroTitle}
            </h1>
            <p className="mt-4 max-w-2xl text-base text-muted-foreground sm:text-lg">
              {page.heroSubtitle}
            </p>
            <div className="mt-8">
              <PlatformLandingStoreCta
                source="landing"
                article={`for-${page.slug}`}
                category={page.businessTypeId}
                placeholder={`e.g. ${page.sampleStoreName}`}
              />
              <p className="mt-2 text-xs text-muted-foreground">
                Free live storefront preview in under 2 minutes. No card
                required.
              </p>
            </div>
          </section>

          <section className="container mx-auto mt-16 max-w-5xl px-4 md:px-6">
            <div className="rounded-2xl border border-border bg-card p-6 sm:p-8">
              <h2 className="text-xl font-bold tracking-tight text-foreground sm:text-2xl">
                Built to eliminate daily selling friction
              </h2>
              <ul className="mt-5 grid gap-3 sm:grid-cols-3">
                {page.painPoints.map((point) => (
                  <li
                    key={point}
                    className="flex items-start gap-2.5 text-sm text-muted-foreground"
                  >
                    <CheckCircle2
                      className="mt-0.5 size-4 shrink-0 text-primary"
                      aria-hidden="true"
                    />
                    <span>{point}</span>
                  </li>
                ))}
              </ul>
            </div>
          </section>

          <section className="container mx-auto mt-16 max-w-5xl px-4 md:px-6">
            <h2 className="text-2xl font-bold tracking-tight text-foreground">
              Everything your {page.shortLabel.toLowerCase()} store needs
            </h2>
            <ul className="mt-6 grid gap-5 sm:grid-cols-2">
              {page.features.map((feature) => (
                <li
                  key={feature.title}
                  className="rounded-2xl border border-border bg-card p-6"
                >
                  <h3 className="text-base font-semibold text-foreground">
                    {feature.title}
                  </h3>
                  <p className="mt-2 text-sm text-muted-foreground">
                    {feature.description}
                  </p>
                </li>
              ))}
            </ul>
          </section>

          <section className="container mx-auto mt-16 max-w-5xl px-4 md:px-6">
            <h2 className="text-2xl font-bold tracking-tight text-foreground">
              Frequently asked questions
            </h2>
            <dl className="mt-6 space-y-4">
              {page.faqs.map((faq) => (
                <div
                  key={faq.question}
                  className="rounded-2xl border border-border bg-card p-6"
                >
                  <dt className="text-base font-semibold text-foreground">
                    {faq.question}
                  </dt>
                  <dd className="mt-2 text-sm text-muted-foreground">
                    {faq.answer}
                  </dd>
                </div>
              ))}
            </dl>
          </section>

          <section className="container mx-auto mt-16 max-w-5xl px-4 md:px-6">
            <div className="rounded-2xl border border-primary/20 bg-primary/5 p-6 sm:p-8">
              <h2 className="text-xl font-bold tracking-tight text-foreground sm:text-2xl">
                Preview your {page.shortLabel.toLowerCase()} store now
              </h2>
              <p className="mt-2 max-w-xl text-sm text-muted-foreground">
                See your brand name, layout, and starter catalog before creating
                your account.
              </p>
              <div className="mt-5">
                <PlatformLandingStoreCta
                  source="landing"
                  article={`for-${page.slug}-footer`}
                  category={page.businessTypeId}
                  placeholder={`e.g. ${page.sampleStoreName}`}
                />
              </div>
            </div>
          </section>

          <nav
            aria-label="Explore more store types and comparisons"
            className="container mx-auto mt-14 max-w-5xl border-t border-border px-4 pt-8 md:px-6"
          >
            <div className="grid gap-8 sm:grid-cols-2">
              <div>
                <h2 className="text-sm font-semibold uppercase tracking-wide text-muted-foreground">
                  Other industries on Baci
                </h2>
                <ul className="mt-3 flex flex-wrap gap-2">
                  {relatedVerticals.map((item) => (
                    <li key={item.slug}>
                      <Link
                        href={asRoute(`/for/${item.slug}`)}
                        className="inline-flex rounded-lg border border-border bg-card px-3 py-1.5 text-sm text-foreground transition-colors hover:border-primary"
                      >
                        {item.shortLabel}
                      </Link>
                    </li>
                  ))}
                </ul>
              </div>
              <div>
                <h2 className="text-sm font-semibold uppercase tracking-wide text-muted-foreground">
                  Compare Baci
                </h2>
                <ul className="mt-3 flex flex-wrap gap-2">
                  {PLATFORM_COMPARISON_PAGES.map((item) => (
                    <li key={item.slug}>
                      <Link
                        href={asRoute(`/compare/${item.slug}`)}
                        className="inline-flex rounded-lg border border-border bg-card px-3 py-1.5 text-sm text-foreground transition-colors hover:border-primary"
                      >
                        Baci vs {item.competitorName}
                      </Link>
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          </nav>
        </main>

        <PlatformFooter />
      </div>
    </AppBody>
  );
}
