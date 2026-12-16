import { Recycle } from 'lucide-react';
import { REPAIRS_TRUST_FAQ_ITEMS } from '@/lib/storefront/lifecycle-service-schemas';

export function RepairsRecyclingSection() {
  return (
    <div className="space-y-6">
      <section
        aria-labelledby="repairs-trust-faq-title"
        className="bg-store-background rounded-3xl p-6 md:p-8 border border-store-border"
      >
        <h2
          id="repairs-trust-faq-title"
          className="text-xl md:text-2xl font-bold text-store-background-text mb-4"
        >
          Before You Book a Repair
        </h2>
        <dl className="grid gap-4 md:grid-cols-3">
          {REPAIRS_TRUST_FAQ_ITEMS.map((item) => (
            <div
              key={item.question}
              className="rounded-2xl border border-store-border/70 bg-store-secondary/40 p-4"
            >
              <dt className="font-semibold text-sm text-store-background-text mb-2">
                {item.question}
              </dt>
              <dd className="text-sm leading-6 text-store-background-text/70">
                {item.answer}
              </dd>
            </div>
          ))}
        </dl>
      </section>

      <section className="bg-store-secondary rounded-3xl p-8 md:p-12 text-center border border-store-border">
        <Recycle className="ogabassey-repairs-eco-icon mx-auto mb-6" size={32} />
        <h2 className="text-2xl md:text-3xl font-bold text-store-background-text mb-4">
          Beyond Repair? Recycle Responsibly.
        </h2>
        <p className="text-store-background-text/65 max-w-2xl mx-auto">
          Contact support before bringing an end-of-life device to the store.
          Confirm whether collection is available, which devices are accepted and
          how disposal is handled. Remove personal data before handing over a
          device.
        </p>
      </section>
    </div>
  );
}
