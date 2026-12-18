// Shared repair presentation uses merchant colors in both light and dark themes.
// Keep committed LCP hero dimensions and copy in their existing components.
export const repairsPageStyles = `
.ogabassey-repairs-surface {
  --repair-surface: var(--store-surface, var(--store-background, var(--store-surface-paper-default, #faf8f5)));
  --repair-ink: var(--store-background-text, var(--store-surface-ink-default, #231f1c));
  --repair-border: var(--store-border, color-mix(in srgb, var(--repair-ink) 15%, var(--repair-surface)));
  --repair-muted: color-mix(in srgb, var(--repair-ink) 72%, var(--repair-surface));
  --repair-warm: color-mix(in srgb, var(--repair-surface) 94%, var(--repair-ink));
  --repair-accent: color-mix(in srgb, var(--store-accent, var(--store-primary, var(--store-swap-primary-default, #c82b30))) 76%, var(--repair-ink));
  --repair-tint: color-mix(in srgb, var(--store-primary, var(--store-swap-primary-default, #c82b30)) 8%, var(--repair-surface));
  background: var(--repair-warm);
  color: var(--repair-ink);
}
.ogabassey-repairs-surface .ogabassey-repairs-eco-icon {
  color: color-mix(in srgb, var(--store-hero-tone-green, #27804b) 62%, var(--repair-ink));
}
.ogabassey-repairs-surface .ogabassey-repairs-content {
  max-width: none;
  padding-inline: 16px;
}
@media (min-width: 768px) {
  .ogabassey-repairs-surface .ogabassey-repairs-content { padding-inline: 24px; }
}
.ogabassey-repairs-surface .bg-store-background {
  background: var(--repair-surface);
}
.ogabassey-repairs-surface .border-store-border {
  border-color: var(--repair-border);
}
.ogabassey-repairs-surface :is(h1, h2, h3, h4):not([data-cwv-lcp-copy]) {
  letter-spacing: -.025em;
  text-wrap: balance;
}
.ogabassey-repairs-surface :is([class*="text-store-background-text/55"], [class*="text-store-background-text/50"], [class*="text-store-background-text/60"], [class*="text-store-background-text/65"]) {
  color: var(--repair-muted);
}
.ogabassey-repairs-surface :is(a, button, input, textarea, select):focus-visible {
  outline: 3px solid var(--repair-accent);
  outline-offset: 4px;
}
.ogabassey-repairs-surface a[class*="rounded-2xl"],
.ogabassey-repairs-surface div[class*="rounded-2xl"][class*="border-store-border"] {
  border-radius: 20px;
}
.ogabassey-repairs-surface a[class*="rounded-2xl"] {
  min-width: 0;
  text-decoration: none;
}
.ogabassey-repairs-surface input[type="search"] {
  min-height: 52px;
  border-radius: 16px;
}
.ogabassey-repairs-surface fieldset button {
  min-height: 44px;
  padding-inline: 18px;
}
.ogabassey-repairs-surface .ogabassey-repair-wizard {
  --theme-primary: var(--store-primary, var(--repair-accent));
  background: var(--repair-surface);
  color: var(--repair-ink);
  border: 1px solid var(--repair-border);
  border-radius: 24px;
  box-shadow: 0 12px 40px color-mix(in srgb, var(--repair-ink) 4%, transparent);
}
.ogabassey-repairs-surface .ogabassey-repair-wizard :is(input, textarea, select, [role="combobox"]) {
  background: var(--repair-surface);
  color: var(--repair-ink);
  border-radius: 12px;
  min-height: 46px;
}
.ogabassey-repairs-surface .ogabassey-repair-wizard :is(input, textarea, select, [role="combobox"]):not([aria-invalid="true"]) {
  border-color: var(--repair-border);
}
.ogabassey-repairs-surface .ogabassey-repair-wizard :is(.text-muted-foreground, [class*="text-gray-500"], [class*="text-gray-600"]) {
  color: var(--repair-muted);
}
.ogabassey-repairs-surface .ogabassey-repair-wizard :is(.bg-secondary, .bg-muted, .bg-gray-50) {
  background: var(--repair-warm);
}
.ogabassey-repairs-surface .ogabassey-repair-wizard :is(.text-store-primary, .text-primary) {
  color: var(--repair-accent);
}
.ogabassey-repairs-surface .ogabassey-repair-wizard button {
  min-height: 44px;
}
.ogabassey-repairs-surface .repair-status-error {
  background: color-mix(in srgb, var(--repair-surface) 90%, var(--store-swap-primary-default, #c82b30));
  border-color: color-mix(in srgb, var(--repair-surface) 76%, var(--store-swap-primary-default, #c82b30));
  color: var(--repair-accent);
}
.ogabassey-repairs-surface .repair-status-timeline {
  background: var(--repair-warm);
}
.ogabassey-repairs-surface .repair-status-timeline li[data-step-state="current"] {
  background: var(--repair-surface);
  border-radius: 12px;
  font-weight: 700;
}
.ogabassey-repairs-surface .repair-status-timeline li {
  padding: 6px;
}
.ogabassey-repairs-surface .repair-status-timeline li[data-step-state="upcoming"] span {
  color: var(--repair-muted);
}
.ogabassey-repairs-surface .repair-wizard-state {
  background: var(--repair-surface);
  color: var(--repair-ink);
}
.ogabassey-repairs-surface .repair-wizard-review {
  background: var(--repair-warm);
  color: var(--repair-ink);
}
.ogabassey-repairs-surface .repair-wizard-review dt {
  color: var(--repair-muted);
}
@media (prefers-reduced-motion: reduce) {
  .ogabassey-repairs-surface * {
    transition-duration: 0s !important;
    animation-duration: 0s !important;
  }
}
`;
