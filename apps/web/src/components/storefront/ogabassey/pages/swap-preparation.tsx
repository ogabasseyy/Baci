import { SWAP_FAQ_ITEMS } from '@/lib/storefront/swap-faq-items';

export function SwapPreparation() {
  return (
    <section className="ogabassey-swap-preparation px-4 pb-12 pt-6 md:px-6">
      <div className="rounded-3xl border border-store-border bg-store-background p-6 md:p-8">
        <h2 className="text-xl font-bold text-store-background-text">
          How to prepare your device for swap
        </h2>
        <div className="mt-3 text-sm leading-6 text-store-background-text/70 md:text-base md:leading-7">
          <p>
            Use the swap page to estimate trade-in value before you upgrade.
            Support may request a clearer video or physical inspection before
            confirming the final credit toward your next purchase.
          </p>
        </div>
        <dl className="mt-6 grid gap-4 md:grid-cols-2">
          {SWAP_FAQ_ITEMS.map((item) => (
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
