import { CheckCircle2 } from 'lucide-react';
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import AppBody from '@/components/app-body';
import { PlatformFooter } from '@/components/platform/footer';
import { PlatformHeader } from '@/components/platform/header';
import { PlatformLandingStoreCta } from '@/components/platform/platform-landing-store-cta';
import { JsonLd } from '@/components/seo/json-ld';
import {
  getPlatformComparisonPage,
  PLATFORM_COMPARISON_PAGES,
} from '@/config/platform-comparison-pages';
import { PLATFORM_VERTICAL_PAGES } from '@/config/platform-vertical-pages';
import { asRoute } from '@/lib/routes';
import { generateBreadcrumbSchema, generateFAQSchema } from '@/lib/seo-utils';

const SITE_URL = 'https://usebaci.com';

interface PageProps {
  params: Promise<{ competitor: string }>;
}

export function generateStaticParams() {
  return PLATFORM_COMPARISON_PAGES.map((page) => ({ competitor: page.slug }));
}

export async function generateMetadata({
  params,
}: PageProps): Promise<Metadata> {
  const { competitor } = await params;
  const page = getPlatformComparisonPage(competitor);
  if (!page) {
    return { title: 'Page Not Found | Baci' };
  }
  const url = `${SITE_URL}/compare/${page.slug}`;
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

export default async function PlatformComparisonLandingPage({
  params,
}: PageProps) {
  const { competitor } = await params;
  const page = getPlatformComparisonPage(competitor);
  if (!page) {
    notFound();
  }

  const pageUrl = `${SITE_URL}/compare/${page.slug}`;
  const breadcrumbSchema = generateBreadcrumbSchema([
    { name: 'Baci', url: SITE_URL },
    { name: `Baci vs ${page.competitorName}`, url: pageUrl },
  ]);
  const faqSchema = generateFAQSchema([...page.faqs]);
  const otherComparisons = PLATFORM_COMPARISON_PAGES.filter(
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
            <div className="mt-6 rounded-2xl border border-primary/20 bg-primary/5 p-5">
              <h2 className="text-xs font-semibold uppercase tracking-wide text-primary">
                Quick Verdict
              </h2>
              <p className="mt-1.5 text-sm text-foreground">{page.verdict}</p>
            </div>
            <div className="mt-8">
              <PlatformLandingStoreCta
                source="compare"
                article={`compare-${page.slug}`}
                buttonLabel="Try Baci free"
              />
            </div>
          </section>

          <section className="container mx-auto mt-16 max-w-5xl px-4 md:px-6">
            <h2 className="text-2xl font-bold tracking-tight text-foreground">
              Feature-by-feature comparison
            </h2>
            <div className="mt-6 overflow-x-auto rounded-2xl border border-border bg-card">
              <table className="w-full border-collapse text-left text-sm">
                <thead>
                  <tr className="border-b border-border bg-muted/40">
                    <th scope="col" className="px-5 py-3.5 font-semibold">
                      Feature
                    </th>
                    <th
                      scope="col"
                      className="px-5 py-3.5 font-semibold text-primary"
                    >
                      Baci
                    </th>
                    <th scope="col" className="px-5 py-3.5 font-semibold">
                      {page.competitorName}
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {page.rows.map((row) => (
                    <tr key={row.feature}>
                      <th
                        scope="row"
                        className="px-5 py-4 font-medium text-foreground"
                      >
                        {row.feature}
                      </th>
                      <td className="px-5 py-4 text-foreground">{row.baci}</td>
                      <td className="px-5 py-4 text-muted-foreground">
                        {row.competitor}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="mt-3 text-xs text-muted-foreground">
              Comparison details last verified: {page.lastVerified}. Third-party
              features and pricing may change over time.
            </p>
          </section>

          <section className="container mx-auto mt-16 max-w-5xl px-4 md:px-6">
            <div className="grid gap-6 sm:grid-cols-2">
              <div className="rounded-2xl border border-primary/20 bg-primary/5 p-6">
                <h2 className="text-lg font-bold text-foreground">
                  Choose Baci if...
                </h2>
                <ul className="mt-4 space-y-3">
                  {page.whenToChooseBaci.map((item) => (
                    <li
                      key={item}
                      className="flex items-start gap-2.5 text-sm text-foreground"
                    >
                      <CheckCircle2
                        className="mt-0.5 size-4 shrink-0 text-primary"
                        aria-hidden="true"
                      />
                      <span>{item}</span>
                    </li>
                  ))}
                </ul>
              </div>
              <div className="rounded-2xl border border-border bg-card p-6">
                <h2 className="text-lg font-bold text-foreground">
                  Choose {page.competitorName} if...
                </h2>
                <ul className="mt-4 space-y-3">
                  {page.whenToChooseCompetitor.map((item) => (
                    <li
                      key={item}
                      className="flex items-start gap-2.5 text-sm text-muted-foreground"
                    >
                      <CheckCircle2
                        className="mt-0.5 size-4 shrink-0 text-muted-foreground"
                        aria-hidden="true"
                      />
                      <span>{item}</span>
                    </li>
                  ))}
                </ul>
              </div>
            </div>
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

          <nav
            aria-label="Explore more comparisons and store types"
            className="container mx-auto mt-14 max-w-5xl border-t border-border px-4 pt-8 md:px-6"
          >
            <div className="grid gap-8 sm:grid-cols-2">
              <div>
                <h2 className="text-sm font-semibold uppercase tracking-wide text-muted-foreground">
                  More comparisons
                </h2>
                <ul className="mt-3 flex flex-wrap gap-2">
                  {otherComparisons.map((item) => (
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
              <div>
                <h2 className="text-sm font-semibold uppercase tracking-wide text-muted-foreground">
                  Built for your industry
                </h2>
                <ul className="mt-3 flex flex-wrap gap-2">
                  {PLATFORM_VERTICAL_PAGES.map((item) => (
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
            </div>
          </nav>
        </main>

        <PlatformFooter />
      </div>
    </AppBody>
  );
}
