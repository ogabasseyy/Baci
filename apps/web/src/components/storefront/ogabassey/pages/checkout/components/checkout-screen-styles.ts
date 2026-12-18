// Scoped to the checkout shell so its initial paint matches the warm cart.
export const checkoutScreenStyles = `
.ogabassey-checkout-page {
  --checkout-surface: var(--store-surface, var(--store-background, #fff));
  --checkout-ink: var(--store-background-text, #1e1916);
  --checkout-muted: color-mix(in srgb, var(--checkout-ink) 72%, var(--checkout-surface));
  --checkout-border: color-mix(in srgb, var(--checkout-ink) 15%, var(--checkout-surface));
  --checkout-warm: color-mix(in srgb, var(--checkout-surface) 94%, var(--checkout-ink));
  --checkout-accent: color-mix(in srgb, var(--store-primary, #d62027) 66%, var(--checkout-ink));
  background: var(--checkout-warm);
  color: var(--checkout-ink);
}
.ogabassey-checkout-page__content { min-width: 0; }
.ogabassey-checkout-page .ogabassey-checkout-page__header {
  background: var(--checkout-surface);
  border-color: var(--checkout-border);
  box-shadow: none;
}
.ogabassey-checkout-page__heading h1 {
  font-size: clamp(1.8rem, 4vw, 2.5rem);
  letter-spacing: -.04em;
  font-weight: 800;
  line-height: 1.15;
}
.ogabassey-checkout-page .ogabassey-checkout-page__step,
.ogabassey-checkout-page .ogabassey-checkout-page__summary {
  background: var(--checkout-surface);
  border-color: var(--checkout-border);
  border-radius: 20px;
  box-shadow: none;
}
.ogabassey-checkout-page :is(.ogabassey-checkout-page__content, .ogabassey-checkout-page__header) :is(.text-gray-900, .text-gray-800, .text-gray-700) { color: var(--checkout-ink); }
.ogabassey-checkout-page :is(.ogabassey-checkout-page__content, .ogabassey-checkout-page__header) :is(.text-gray-600, .text-gray-500, .text-gray-400) { color: var(--checkout-muted); }
.ogabassey-checkout-page :is(.ogabassey-checkout-page__content, .ogabassey-checkout-page__header) :is(.border-gray-100, .border-gray-200, .border-gray-300) { border-color: var(--checkout-border); }
.ogabassey-checkout-page :is(.ogabassey-checkout-page__content, .ogabassey-checkout-page__header) :is(.bg-white, .bg-white\\/90, .bg-white\\/60) { background-color: var(--checkout-surface); }
.ogabassey-checkout-page :is(.ogabassey-checkout-page__content, .ogabassey-checkout-page__header) :is(.bg-gray-50, .bg-gray-100):not(.ogabassey-product-card-image-surface) { background-color: var(--checkout-warm); }
.ogabassey-checkout-page :is(.ogabassey-checkout-page__content, .ogabassey-checkout-page__header) .text-store-primary { color: var(--checkout-accent); }
.ogabassey-checkout-page :is(.ogabassey-checkout-page__content, .ogabassey-checkout-page__header) :is(input:not([type=checkbox]):not([type=radio]), select, textarea) {
  background-color: var(--checkout-surface);
  color: var(--checkout-ink);
  min-height: 44px;
}
.ogabassey-checkout-page .ogabassey-checkout-page__content :is(input, select, textarea)[aria-invalid="true"] { border-color: var(--storefront-dark-error, #dc2626); }
.ogabassey-checkout-page__content input::placeholder,
.ogabassey-checkout-page__content textarea::placeholder { color: var(--checkout-muted); opacity: 1; }
.ogabassey-checkout-page :is(.ogabassey-checkout-page__content, .ogabassey-checkout-page__header) :is(a, button, input, select, textarea):focus-visible {
  outline: 2px solid var(--checkout-accent);
  outline-offset: 3px;
}
.ogabassey-checkout-page .ogabassey-checkout-page__step[data-active="true"] { border-color: var(--checkout-accent); }
.ogabassey-checkout-page__step > button, .ogabassey-checkout-page__step > h2 > button { min-height: 64px; }
.ogabassey-checkout-page__summary { overflow-wrap: anywhere; }
.ogabassey-checkout-page__summary > div:first-of-type { scrollbar-width: thin; }
@media (min-width: 1024px) {
  .ogabassey-checkout-page__content > .grid { grid-template-columns: repeat(12, minmax(0, 1fr)); align-items: start; gap: 32px; }
  .ogabassey-checkout-page__content > .grid > .lg\\:col-span-8 { width: 100%; max-width: 880px; justify-self: center; min-width: 0; }
}
@media (prefers-reduced-motion: reduce) {
  .ogabassey-checkout-page *, .ogabassey-checkout-page *::before, .ogabassey-checkout-page *::after { animation-duration: .01ms !important; transition-duration: .01ms !important; }
}
`;
