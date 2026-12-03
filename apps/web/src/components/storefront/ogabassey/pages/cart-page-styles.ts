// Route-scoped styles render with the cart so deferred storefront CSS cannot
// expose both checkout controls or shift the cart layout on first paint.
export const cartPageStyles = `
.ogabassey-cart-page {
  --cart-surface: var(--store-surface, var(--store-background, #fff));
  --cart-ink: var(--store-background-text, #1e1916);
  --cart-primary: var(--store-primary, #d62027);
  --cart-on-primary: var(--store-primary-text, #fff);
  --cart-muted: color-mix(in srgb, var(--cart-ink) 72%, var(--cart-surface));
  --cart-border: color-mix(in srgb, var(--cart-ink) 15%, var(--cart-surface));
  --cart-warm: color-mix(in srgb, #a27347 8%, var(--cart-surface));
  --cart-tint: color-mix(in srgb, var(--cart-primary) 8%, var(--cart-surface));
  --cart-accent: color-mix(in srgb, var(--cart-primary) 66%, var(--cart-ink));
  background: var(--cart-warm);
  color: var(--cart-ink);
  min-height: 62vh;
  padding: 24px 16px;
}
.ogabassey-cart-page__content { width: 100%; }
.ogabassey-cart-page__header {
  display: flex;
  align-items: center;
  gap: 12px;
  margin-block-end: 20px;
}
.ogabassey-cart-page__header h1 {
  font-size: clamp(1.8rem, 4vw, 2.5rem);
  font-weight: 800;
  letter-spacing: -.04em;
  line-height: 1.1;
}
.ogabassey-cart-page__header h1 span {
  color: var(--cart-muted);
  font-size: .6em;
  font-weight: 650;
  letter-spacing: 0;
}
.ogabassey-cart-page__bag {
  display: grid;
  place-items: center;
  inline-size: 48px;
  block-size: 48px;
  border-radius: 15px;
  background: var(--cart-primary);
  color: var(--cart-on-primary);
}
.ogabassey-cart-page__layout,
.ogabassey-cart-page__items { display: grid; gap: 16px; min-width: 0; }
.ogabassey-cart-page__line,
.ogabassey-cart-page__summary {
  background: var(--cart-surface);
  border: 1px solid var(--ogabassey-ticket-border, var(--cart-border));
  border-radius: var(--ogabassey-ticket-radius, 20px);
  padding: 16px;
  min-width: 0;
}
.ogabassey-cart-page__line-main {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr) auto;
  align-items: start;
  gap: 10px;
}
.ogabassey-cart-page__image {
  background: var(--cart-warm);
  border-radius: 14px;
  inline-size: 88px;
  aspect-ratio: 1;
  position: relative;
}
.ogabassey-cart-page__image img { object-fit: contain; padding: 8px; }
.ogabassey-cart-page__details { align-self: center; min-width: 0; }
.ogabassey-cart-page__name {
  font-weight: 750;
  line-height: 1.28;
  overflow-wrap: anywhere;
}
.ogabassey-cart-page__details a:hover { text-decoration: underline; }
.ogabassey-cart-page__line-actions { display: flex; flex-wrap: wrap; }
.ogabassey-cart-page__variants {
  color: var(--cart-muted);
  overflow-wrap: anywhere;
}
.ogabassey-cart-page__option {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  background: var(--cart-warm);
  border-radius: 6px;
  color: var(--cart-muted);
  font-size: .75rem;
  line-height: 1.25;
  padding: 4px 7px;
  overflow-wrap: anywhere;
}
.ogabassey-cart-page__remove,
.ogabassey-cart-page__quantity button {
  display: grid;
  place-items: center;
  min-width: 44px;
  min-height: 44px;
}
.ogabassey-cart-page__remove { color: var(--cart-muted); border-radius: 12px; }
.ogabassey-cart-page__remove:hover,
.ogabassey-cart-page__quantity button:enabled:hover,
.ogabassey-cart-page__secondary:hover { background: var(--cart-tint); }
.ogabassey-cart-page__line-total {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  margin-top: 14px;
}
.ogabassey-cart-page__quantity {
  display: flex;
  align-items: center;
  border: 1px solid var(--cart-border);
  border-radius: 12px;
  text-align: center;
}
.ogabassey-cart-page__quantity button { border-radius: 11px; }
.ogabassey-cart-page__quantity button:disabled { opacity: .42; }
.ogabassey-cart-page__quantity span {
  min-width: 24px;
  font-size: .875rem;
  font-weight: 750;
  font-variant-numeric: tabular-nums;
}
.ogabassey-cart-page__price {
  margin-inline-start: auto;
  text-align: end;
  font-size: clamp(1rem, 2.5vw, 1.25rem);
  font-weight: 800;
  font-variant-numeric: tabular-nums;
}
.ogabassey-cart-page__previous-price {
  color: var(--cart-muted);
  font-size: .75rem;
  font-weight: 500;
  text-decoration: line-through;
}
.ogabassey-cart-page__accent { color: var(--cart-accent); }
.ogabassey-cart-page__line-actions {
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-top: 14px;
  padding-top: 12px;
  border-top: 1px solid var(--cart-border);
}
.ogabassey-cart-page__line-actions label {
  display: flex;
  align-items: center;
  gap: 8px;
  min-height: 44px;
  cursor: pointer;
}
.ogabassey-cart-page__assurance-title {
  display: flex;
  align-items: center;
  gap: 4px;
  font-size: .8125rem;
  font-weight: 700;
}
.ogabassey-cart-page__assurance-description {
  font-size: .75rem;
  color: var(--cart-muted);
}
.ogabassey-cart-page__switch {
  display: flex;
  align-items: center;
  width: 36px;
  height: 20px;
  padding: 2px;
  border-radius: 20px;
  background: var(--cart-muted);
}
.ogabassey-cart-page__switch::after {
  content: "";
  width: 16px;
  height: 16px;
  border-radius: 50%;
  background: var(--cart-surface);
}
.ogabassey-cart-page__assurance input:checked + .ogabassey-cart-page__switch {
  background: var(--cart-primary);
  justify-content: flex-end;
}
.ogabassey-cart-page :is(a, button):focus-visible,
.ogabassey-cart-page__assurance input:focus-visible + .ogabassey-cart-page__switch {
  outline: 2px solid var(--cart-accent);
  outline-offset: 3px;
}
.ogabassey-cart-page__summary { display: none; }
.ogabassey-cart-page__summary { box-shadow: var(--ogabassey-ticket-shadow, none); }
.ogabassey-cart-page__summary h2 { font-size: 1.25rem; font-weight: 800; }
.ogabassey-cart-page__summary-total {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  align-items: baseline;
  gap: 8px;
  padding-block: 16px;
  margin-block: 8px 4px;
  border-top: 1px dashed var(--ogabassey-ticket-border, var(--cart-border));
  font-weight: 650;
}
.ogabassey-cart-page__summary-total dd {
  font-size: 1.25rem;
  font-weight: 800;
  font-variant-numeric: tabular-nums;
}
.ogabassey-cart-page__secure {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  margin-top: 16px;
  color: var(--cart-muted);
  font-size: .8125rem;
}
.ogabassey-cart-page__primary,
.ogabassey-cart-page__secondary {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  padding: 8px 12px;
  min-height: 44px;
  border-radius: 13px;
  font-size: .875rem;
  font-weight: 750;
}
.ogabassey-cart-page__primary {
  background: var(--cart-primary);
  color: var(--cart-on-primary);
}
.ogabassey-cart-page__primary:hover { filter: brightness(.9); }
.ogabassey-cart-page__secondary { border: 1px solid var(--cart-border); }
.ogabassey-cart-page__summary button { width: 100%; }
.ogabassey-cart-page__summary .ogabassey-cart-page__secondary { margin-top: 10px; }
.ogabassey-cart-page__mobile-checkout {
  position: fixed;
  bottom: 0;
  inset-inline: 0;
  z-index: 40;
  display: flex;
  gap: 8px;
  padding: 10px 16px calc(10px + env(safe-area-inset-bottom));
  background: var(--cart-surface);
  border-top: 1px solid var(--cart-border);
}
.ogabassey-cart-page__mobile-checkout .ogabassey-cart-page__primary {
  flex: 1;
  flex-wrap: wrap;
  gap: 4px 6px;
}
.ogabassey-cart-page__mobile-checkout button svg { flex-shrink: 0; }
.ogabassey-cart-page__empty {
  max-width: 42rem;
  width: 100%;
  margin: 0 auto;
}
.ogabassey-cart-page .ogabassey-cart-empty-state {
  display: grid;
  justify-items: center;
  gap: 12px;
  width: 100%;
  background: var(--cart-surface);
  color: var(--cart-ink);
  border: 1px solid var(--cart-border);
  border-radius: 20px;
  box-shadow: none;
  margin: 0 auto;
  padding: clamp(24px, 5vw, 48px);
  text-align: center;
}
.ogabassey-cart-page .ogabassey-cart-empty-state__visual {
  display: grid;
  place-items: center;
  width: 72px;
  height: 72px;
  border: 0;
  border-radius: 20px;
  background: var(--cart-tint);
  color: var(--cart-accent);
}
.ogabassey-cart-page .ogabassey-cart-empty-state h2 {
  margin: 0;
  color: var(--cart-ink);
  font-size: clamp(1.5rem, 4vw, 2rem);
  font-weight: 800;
  line-height: 1.1;
}
.ogabassey-cart-page .ogabassey-cart-empty-state__description {
  color: var(--cart-muted);
  font-size: .9375rem;
  margin: 0;
}
.ogabassey-cart-page .ogabassey-cart-empty-state__actions {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: 8px;
  margin-top: 8px;
}
.ogabassey-cart-page .ogabassey-cart-empty-state__primary-action {
  background: var(--cart-primary);
  color: var(--cart-on-primary);
}
.ogabassey-cart-page .ogabassey-cart-empty-state__secondary-action {
  color: var(--cart-ink);
  border-color: var(--cart-border);
}
@media (max-width: 767px) {
  .ogabassey-cart-page:has(.ogabassey-cart-page__mobile-checkout) { padding-bottom: calc(6rem + env(safe-area-inset-bottom)); }
}
@media (min-width: 768px) {
  .ogabassey-cart-page { padding: 32px 24px 56px; }
  .ogabassey-cart-page__header { margin-block-end: 24px; }
  .ogabassey-cart-page__layout {
    grid-template-columns: minmax(0, 1fr) clamp(270px, 32%, 448px);
    align-items: start;
    gap: 24px;
  }
  .ogabassey-cart-page__line,
  .ogabassey-cart-page__summary { padding: 20px; }
  .ogabassey-cart-page__line-main { gap: 16px; }
  .ogabassey-cart-page__image { inline-size: 120px; }
  .ogabassey-cart-page__name { font-size: 1.125rem; }
  .ogabassey-cart-page__summary { display: block; position: sticky; top: 96px; }
  .ogabassey-cart-page__mobile-checkout { display: none; }
}
`;
