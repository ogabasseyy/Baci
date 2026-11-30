import { Check, CheckCircle2, Minus } from 'lucide-react';
import Link from 'next/link';
import {
  PRICING_BILLING_GUARANTEES,
  PRICING_COMPARISON_ROWS,
} from '@/app/(platform)/pricing/pricing-data';

function PlanCell({ value }: { value: boolean | string }) {
  if (typeof value === 'string') {
    return (
      <span className="text-sm font-medium text-primary dark:text-white">
        {value}
      </span>
    );
  }
  return value ? (
    <span className="inline-flex size-6 rounded-full bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 items-center justify-center">
      <Check className="size-4" aria-hidden="true" />
      <span className="sr-only">Included</span>
    </span>
  ) : (
    <span className="inline-flex size-6 items-center justify-center text-muted-foreground/50">
      <Minus className="size-4" aria-hidden="true" />
      <span className="sr-only">Not included</span>
    </span>
  );
}

export function PricingComparisonTable() {
  return (
    <section className="container px-4 md:px-6 mt-20 max-w-5xl mx-auto">
      <div className="text-center mb-10">
        <h2 className="text-2xl sm:text-3xl font-bold tracking-tight text-primary dark:text-white mb-2">
          Compare plan capabilities
        </h2>
        <p className="text-muted-foreground">
          Want the complete list?{' '}
          <Link
            href="/features"
            className="font-semibold text-accent hover:underline"
          >
            Explore all built-in capabilities
          </Link>
          .
        </p>
      </div>

      <div className="overflow-x-auto rounded-2xl border border-border bg-card">
        <table className="w-full text-left border-collapse">
          <thead>
            <tr className="border-b border-border bg-slate-50/80 dark:bg-slate-900/60">
              <th
                scope="col"
                className="py-4 px-5 text-sm font-semibold text-primary dark:text-white"
              >
                Capability
              </th>
              <th
                scope="col"
                className="py-4 px-4 text-sm font-semibold text-center text-primary dark:text-white"
              >
                Free
              </th>
              <th
                scope="col"
                className="py-4 px-4 text-sm font-semibold text-center text-primary dark:text-white"
              >
                Pro
              </th>
              <th
                scope="col"
                className="py-4 px-4 text-sm font-semibold text-center text-primary dark:text-white"
              >
                Premium
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border/70">
            {PRICING_COMPARISON_ROWS.map((row) => (
              <tr key={row.feature}>
                <th
                  scope="row"
                  className="py-3.5 px-5 text-sm font-normal text-foreground"
                >
                  {row.feature}
                </th>
                <td className="py-3.5 px-4 text-center">
                  <PlanCell value={row.free} />
                </td>
                <td className="py-3.5 px-4 text-center">
                  <PlanCell value={row.pro} />
                </td>
                <td className="py-3.5 px-4 text-center">
                  <PlanCell value={row.premium} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <ul
        aria-label="Billing guarantees"
        className="mt-8 flex flex-wrap items-center justify-center gap-6 text-sm text-muted-foreground"
      >
        {PRICING_BILLING_GUARANTEES.map((guarantee) => (
          <li key={guarantee} className="inline-flex items-center gap-2">
            <CheckCircle2
              className="size-4 text-accent shrink-0"
              aria-hidden="true"
            />
            <span>{guarantee}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}
