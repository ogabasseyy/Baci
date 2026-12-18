import { CheckCircle2, RefreshCw, Wrench } from 'lucide-react';
import Link from 'next/link';
import { asRoute } from '@/lib/routes';

export function BusinessServicePillars({ prefix }: { prefix: string }) {
  return (
    <section
      aria-labelledby="business-pillars-title"
      className="grid gap-6 md:grid-cols-2"
    >
      <h2 id="business-pillars-title" className="sr-only">
        Business Services
      </h2>
      <article className="rounded-3xl border border-store-border bg-store-secondary/30 p-6 md:p-8">
        <div className="mb-4 inline-flex rounded-xl bg-store-primary/10 p-2.5 text-store-primary">
          <RefreshCw size={22} aria-hidden="true" />
        </div>
        <h3 className="text-xl font-bold md:text-2xl">
          Sell Your Company&apos;s Used Devices
        </h3>
        <p className="mt-2 text-sm leading-6 text-store-background-text/75">
          Turn retired laptops, smartphones, and tablets into cash settlement or
          upgrade credit toward replacement hardware—keeping working devices in
          circulation instead of sitting idle in storage.
        </p>
        <ul className="mt-4 space-y-2 text-sm text-store-background-text/80">
          <li className="flex items-start gap-2">
            <CheckCircle2
              size={16}
              className="mt-0.5 shrink-0 text-store-primary"
              aria-hidden="true"
            />
            Designed for banks, schools, startups, hotels, and NGOs retiring
            10–100+ devices
          </li>
          <li className="flex items-start gap-2">
            <CheckCircle2
              size={16}
              className="mt-0.5 shrink-0 text-store-primary"
              aria-hidden="true"
            />
            Grade changes and final valuation are approved before handover
          </li>
          <li className="flex items-start gap-2">
            <CheckCircle2
              size={16}
              className="mt-0.5 shrink-0 text-store-primary"
              aria-hidden="true"
            />
            Itemised handover summary reconciled by model and agreed value
          </li>
        </ul>
      </article>

      <article className="rounded-3xl border border-store-border bg-store-secondary/30 p-6 md:p-8">
        <div className="mb-4 inline-flex rounded-xl bg-store-primary/10 p-2.5 text-store-primary">
          <Wrench size={22} aria-hidden="true" />
        </div>
        <h3 className="text-xl font-bold md:text-2xl">
          Business Fleet Repair &amp; Maintenance
        </h3>
        <p className="mt-2 text-sm leading-6 text-store-background-text/75">
          <strong>Ogabassey Repair Service</strong> repairs faulty screens,
          batteries, charging ports, and boards for office teams across Lagos so
          your team replaces fewer working machines.
        </p>
        <ul className="mt-4 space-y-2 text-sm text-store-background-text/80">
          <li className="flex items-start gap-2">
            <CheckCircle2
              size={16}
              className="mt-0.5 shrink-0 text-store-primary"
              aria-hidden="true"
            />
            Diagnostics and upfront written quotes before paid repair work
            starts
          </li>
          <li className="flex items-start gap-2">
            <CheckCircle2
              size={16}
              className="mt-0.5 shrink-0 text-store-primary"
              aria-hidden="true"
            />
            Clear communication on part options, turnaround, and unrepairable
            units
          </li>
          <li className="flex items-start gap-2">
            <CheckCircle2
              size={16}
              className="mt-0.5 shrink-0 text-store-primary"
              aria-hidden="true"
            />
            <Link
              href={asRoute(`${prefix}/repairs`)}
              prefetch={false}
              className="underline underline-offset-4"
            >
              Browse standard Repair Lab quotes
            </Link>
          </li>
        </ul>
      </article>
    </section>
  );
}
