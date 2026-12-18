const CART_STYLES = `
html:has(.ogab-cart-drawer) { overflow: hidden; }
html:has(.ogab-cart-drawer) .ogabassey-chat-anchor { display: none; }

.ogab-cart-drawer {
  --drawer-surface: light-dark(#fffaf6, #241c18);
  --drawer-card: light-dark(#fffdfb, #302621);
  --drawer-soft: light-dark(#f9eee7, #392c25);
  --drawer-image: light-dark(#f3ebe5, var(--ogabassey-thumbnail-dark, #ded0c5));
  --drawer-ink: light-dark(#2b211c, #fff6ef);
  --drawer-muted: light-dark(#67554b, #d6c2b6);
  --drawer-line: light-dark(#e6d8cf, #58453b);
  --drawer-accent: light-dark(#a22125, #ffb0a8);
  position: fixed;
  inset: 0;
  z-index: 80;
  overflow: hidden;
}
.ogab-cart-drawer__backdrop {
  position: absolute;
  inset: 0;
  width: 100%;
  background: rgb(23 16 13 / 60%);
  touch-action: none;
}
.ogab-cart-drawer__panel {
  position: absolute;
  inset-block: 0;
  inset-inline-end: 0;
  display: flex;
  flex-direction: column;
  width: min(100%, 29rem);
  background: var(--drawer-surface);
  color: var(--drawer-ink);
  box-shadow: -1.25rem 0 4rem rgb(23 16 13 / 25%);
  animation: ogab-cart-drawer-enter 220ms ease-out;
}
@keyframes ogab-cart-drawer-enter {
  from { transform: translateX(100%); }
}
@media (prefers-reduced-motion: reduce) {
  .ogab-cart-drawer__panel { animation: none; }
}
.ogab-cart-drawer__panel :is(button, a):focus-visible {
  outline: 2px solid var(--drawer-accent);
  outline-offset: 2px;
}
.ogab-cart-drawer__header,
.ogab-cart-drawer__body,
.ogab-cart-drawer__footer {
  padding-inline: clamp(0.75rem, 4vw, 1.5rem);
}
.ogab-cart-drawer__header {
  display: flex;
  flex: none;
  align-items: center;
  gap: 0.75rem;
  padding-block: max(0.875rem, env(safe-area-inset-top)) 0.875rem;
  border-block-end: 1px solid var(--drawer-line);
}
.ogab-cart-drawer__title {
  font-size: 1.375rem;
  line-height: 1.2;
  font-weight: 750;
  letter-spacing: -0.03em;
}
.ogab-cart-drawer__bag,
.ogab-cart-drawer__icon {
  display: inline-grid;
  flex: none;
  width: 2.75rem;
  height: 2.75rem;
  place-items: center;
}
.ogab-cart-drawer__bag {
  border-radius: 0.875rem;
  background: var(--drawer-soft);
  color: var(--drawer-accent);
}
.ogab-cart-drawer__icon {
  border-radius: 50%;
  color: var(--drawer-muted);
}
.ogab-cart-drawer__icon:hover,
.ogab-cart-drawer__step:hover:not(:disabled) {
  background: var(--drawer-soft);
  color: var(--drawer-accent);
}
.ogab-cart-drawer__muted { color: var(--drawer-muted); }
.ogab-cart-drawer__accent { color: var(--drawer-accent); }
.ogab-cart-drawer__body {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  overscroll-behavior: contain;
  padding-block: 1rem;
}
.ogab-cart-drawer__empty {
  display: grid;
  min-height: 100%;
  align-content: center;
  place-items: center;
  gap: 0.625rem;
  text-align: center;
}
.ogab-cart-drawer__empty .ogab-cart-drawer__secondary {
  margin-block-start: 0.375rem;
}
.ogab-cart-drawer__lines {
  display: grid;
  gap: 0.75rem;
}
.ogab-cart-drawer__line {
  display: grid;
  grid-template-columns: clamp(3rem, 18vw, 5rem) minmax(0, 1fr);
  gap: 0.75rem;
  padding: 0.75rem;
  border: 1px solid var(--drawer-line);
  border-radius: 1rem;
  background: var(--drawer-card);
}
.ogab-cart-drawer__image {
  position: relative;
  display: block;
  align-self: start;
  aspect-ratio: 1;
  border-radius: 0.7rem;
  background: var(--drawer-image);
  isolation: isolate;
}
.ogab-cart-drawer__name {
  color: var(--drawer-ink);
  font-size: 0.875rem;
  font-weight: 700;
  overflow-wrap: anywhere;
}
.ogab-cart-drawer__name:hover { text-decoration: underline; }
.ogab-cart-drawer__line-action-row {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-end;
  justify-content: space-between;
  gap: 0.5rem;
  margin-block-start: 0.625rem;
}
.ogab-cart-drawer__quantity {
  display: flex;
  align-items: center;
  width: fit-content;
  border: 1px solid var(--drawer-line);
  border-radius: 0.625rem;
  font-variant-numeric: tabular-nums;
}
.ogab-cart-drawer__step {
  display: grid;
  width: 2.25rem;
  height: 2.75rem;
  place-items: center;
  border-radius: 0.5rem;
}
.ogab-cart-drawer__step:disabled { opacity: 0.5; }
.ogab-cart-drawer__assurance {
  grid-column: 1 / -1;
  padding-block-start: 0.75rem;
  border-block-start: 1px solid var(--drawer-line);
  --store-background-text: var(--drawer-ink);
  --store-primary: var(--drawer-accent);
}
.ogab-cart-drawer__assurance > div { max-width: 100%; }
.ogab-cart-drawer__assurance input + span { border: 1px solid var(--drawer-muted); }
.ogab-cart-drawer__footer {
  flex: none;
  display: grid;
  gap: 0.625rem;
  max-height: 60%;
  overflow: auto;
  overscroll-behavior: contain;
  padding-block: 1rem max(0.75rem, env(safe-area-inset-bottom));
  border-block-start: 1px solid var(--drawer-line);
  background: var(--drawer-soft);
}
.ogab-cart-drawer__secondary,
.ogab-cart-drawer__checkout {
  display: flex;
  min-height: 2.75rem;
  align-items: center;
  justify-content: center;
  gap: 0.5rem;
  border: 1px solid transparent;
  border-radius: 0.75rem;
  padding: 0.5rem 0.875rem;
  font-size: 0.875rem;
  font-weight: 700;
}
.ogab-cart-drawer__secondary {
  background: var(--drawer-card);
  color: var(--drawer-ink);
  border-color: var(--drawer-line);
}
.ogab-cart-drawer__secondary:hover { border-color: var(--drawer-muted); }
.ogab-cart-drawer__checkout {
  background: #bd202b;
  color: white;
}
.ogab-cart-drawer__checkout:hover:not(:disabled) { background: #9e1922; }
.ogab-cart-drawer__checkout:disabled { opacity: 0.7; }
`;

export function CartSidebarStyles() {
  return (
    <style href="ogabassey-cart-sidebar" precedence="high">
      {CART_STYLES}
    </style>
  );
}
