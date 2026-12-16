import { IMEI_CHECK_FAQ_ITEMS } from '@/lib/storefront/imei-check-faq-items';

export function ImeiCheckerGuidance() {
  return (
    <section className="imei-checker-guidance pb-12 pt-8">
      <div className="rounded-3xl border border-store-border bg-store-background p-6 md:p-8">
        <h2 className="text-xl font-bold text-store-background-text">
          What to confirm before running an IMEI check
        </h2>
        <div className="mt-3 text-sm leading-6 text-store-background-text/70 md:text-base md:leading-7">
          <p>
            An IMEI check helps verify a phone identity before purchase,
            repair, swap or resale. Review the available report for signs of a
            stolen, iCloud-locked, or refurbished &quot;brand new&quot; phone,
            and pair every check with a physical inspection before paying.
          </p>
        </div>
        <dl className="mt-6 grid gap-4 md:grid-cols-2">
          {IMEI_CHECK_FAQ_ITEMS.map((item) => (
            <div
              key={item.question}
              className="rounded-2xl border border-store-border/70 bg-store-secondary/35 p-4"
            >
              <dt className="font-semibold text-sm text-store-background-text">
                {item.question}
              </dt>
              <dd className="mt-1.5 text-sm leading-6 text-store-background-text/70">
                {item.answer}
              </dd>
            </div>
          ))}
        </dl>
      </div>
    </section>
  );
}
