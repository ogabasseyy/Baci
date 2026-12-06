// Route-scoped presentation only. Semantic result tones remain distinct from
// merchant action colors; the committed hero keeps its measured typography.
export const imeiCheckerPageStyles = `
.ogabassey-imei-page {
  --imei-paper: var(--store-background, var(--store-surface-paper-default, #faf8f5));
  --imei-ink: var(--store-background-text, var(--store-surface-ink-default, #231f1c));
  --imei-card: color-mix(in srgb, var(--imei-paper) 97%, var(--imei-ink));
  --imei-soft: color-mix(in srgb, var(--imei-paper) 92%, var(--imei-ink));
  --imei-muted: color-mix(in srgb, var(--imei-ink) 74%, var(--imei-paper));
  --imei-line: var(--store-border, color-mix(in srgb, var(--imei-ink) 16%, var(--imei-paper)));
  --imei-primary: var(--store-primary, var(--store-swap-primary-default, #c82b30));
  --imei-primary-text: var(--store-primary-text, var(--store-swap-primary-text-default, #ffffff));
  --imei-primary-hover: color-mix(in srgb, var(--imei-primary) 86%, var(--imei-ink));
  --imei-accent: color-mix(in srgb, var(--store-accent, var(--imei-primary)) 76%, var(--imei-ink));
  --store-muted-text: var(--imei-muted);
  --store-icon-muted: var(--imei-muted);
  --store-muted-surface: var(--imei-soft);
  --store-success-text: color-mix(in srgb, var(--store-hero-tone-green, #27804b) 62%, var(--imei-ink));
  --store-success-bg: color-mix(in srgb, var(--imei-paper) 90%, var(--store-hero-tone-green, #27804b));
  --store-success-border: color-mix(in srgb, var(--imei-paper) 78%, var(--store-hero-tone-green, #27804b));
  --store-danger-text: color-mix(in srgb, var(--store-swap-primary-default, #c82b30) 68%, var(--imei-ink));
  --store-danger-bg: color-mix(in srgb, var(--imei-paper) 90%, var(--store-swap-primary-default, #c82b30));
  --store-danger-border: color-mix(in srgb, var(--imei-paper) 76%, var(--store-swap-primary-default, #c82b30));
  --store-warning-text: color-mix(in srgb, var(--store-hero-tone-amber, #b86214) 62%, var(--imei-ink));
  --store-warning-bg: color-mix(in srgb, var(--imei-paper) 90%, var(--store-hero-tone-amber, #b86214));
  --store-warning-border: color-mix(in srgb, var(--imei-paper) 76%, var(--store-hero-tone-amber, #b86214));
  --store-accent-bg: color-mix(in srgb, var(--imei-paper) 90%, var(--store-hero-tone-blue, #2f64bd));
  background:var(--imei-paper);
  color:var(--imei-ink);
}
.ogabassey-imei-content { max-width:none; padding-inline:16px; }
.ogabassey-imei-page :is(.text-gray-900,.text-gray-800,.text-gray-700) { color:var(--imei-ink); }
.ogabassey-imei-page :is(.text-gray-600,.text-gray-500,.text-gray-400) { color:var(--imei-muted); }
.ogabassey-imei-page .bg-white { background:var(--imei-card); }
.ogabassey-imei-page :is(.bg-gray-50,.bg-gray-100) { background:var(--imei-soft); }
.ogabassey-imei-page :is(.border-gray-50,.border-gray-100,.border-gray-200) { border-color:var(--imei-line); }
.ogabassey-imei-page [class*="text-[var(--store-primary)]"] { color:var(--imei-accent); }
.ogabassey-imei-page :is(button,a,input):focus-visible { outline:3px solid var(--imei-accent); outline-offset:4px; }
.ogabassey-imei-page [data-imei-lcp-hero] { color:var(--imei-ink); }
.ogabassey-imei-page [data-imei-lcp-hero] div[class*="justify-center"][class*="gap-6"] { flex-wrap:wrap; gap:12px 24px; }
.imei-checker-workspace { display:flex; flex-direction:column; gap:24px; }
.imei-checker-identifier-panel { width:100%; max-width:none; margin:0; padding:24px; border:1px solid var(--imei-line); border-radius:20px; background:var(--imei-card); }
.imei-checker-panel-heading h2 { font-size:1.15rem; font-weight:750; margin:0 0 6px; }
.imei-checker-panel-heading p { color:var(--imei-muted); font-size:.85rem; margin:0 0 18px; }
.imei-checker-identifier-panel>div[class*="shadow-xl"] { padding:0; border:0; background:transparent; box-shadow:none; }
.imei-checker-identifier-panel form { align-items:stretch; }
.imei-checker-identifier-panel form input { min-width:0; font-size:1.1rem; background:var(--imei-soft); color:var(--imei-ink); letter-spacing:.07em; }
.imei-checker-identifier-panel form input::placeholder { color:var(--imei-muted); font-size:.9rem; }
.imei-checker-identifier-panel form button { min-height:52px; background:var(--imei-primary); color:var(--imei-primary-text); border-radius:12px; box-shadow:none; }
.imei-checker-identifier-panel form button:hover { background:var(--imei-primary-hover); }
.imei-checker-identifier-panel form button:disabled { opacity:.55; }
.imei-checker-find-help { margin-top:14px; font-size:.8rem; color:var(--imei-muted); }
.imei-checker-find-help summary { cursor:pointer; padding-block:8px; width:fit-content; }
.imei-checker-find-help summary:focus-visible { outline:3px solid var(--imei-accent); outline-offset:4px; }
.imei-checker-device-search { width:100%; max-width:none; margin:0; }
.imei-checker-device-search>p { text-align:left; font-size:.8rem; color:var(--imei-muted); }
.imei-checker-device-search input { background:var(--imei-card); border-color:var(--imei-line); }
.imei-checker-options { width:100%; max-width:none; margin:0; }
.imei-checker-options>p { text-align:left; font-size:.85rem; font-weight:650; color:var(--imei-ink); }
.ogabassey-imei-page [role="tablist"] { gap:8px; justify-content:flex-start; }
.ogabassey-imei-page [role="tab"] { min-height:44px; padding:10px 16px; flex-direction:row; gap:8px; background:var(--imei-card); border:1px solid var(--imei-line); border-radius:12px; }
.ogabassey-imei-page [role="tab"] svg { width:18px; height:18px; }
.ogabassey-imei-page [role="tab"][aria-selected="true"] { background:var(--imei-soft); border-color:var(--imei-accent); color:var(--imei-accent); }
.ogabassey-imei-page [role="radiogroup"][aria-label="Brand"] { flex-wrap:wrap; overflow:visible; gap:8px; }
.ogabassey-imei-page [role="radiogroup"][aria-label="Brand"] [role="radio"] { border-color:var(--imei-line); background:var(--imei-card); font-size:.75rem; }
.ogabassey-imei-page [role="radiogroup"][aria-label="Brand"] [aria-checked="true"] { color:var(--imei-accent); background:var(--imei-soft); border-color:var(--imei-accent); }
.ogabassey-imei-page [role="radiogroup"][aria-label="Service tier"] { grid-template-columns:repeat(4,minmax(0,1fr)); gap:16px; }
.ogabassey-imei-page [role="radiogroup"][aria-label="Service tier"]>div>h3 { color:var(--imei-muted); font-size:.72rem; min-height:28px; }
.ogabassey-imei-page [role="radiogroup"][aria-label="Service tier"] button[role="radio"] { display:grid; grid-template-columns:minmax(0,1fr) auto; grid-template-rows:auto auto; align-content:center; gap:5px 8px; background:var(--imei-card); border:1px solid var(--imei-line); border-radius:12px; padding:16px; min-height:92px; height:auto; }
.ogabassey-imei-page [role="radiogroup"][aria-label="Service tier"] button[role="radio"]>div:first-of-type { display:none; }
.ogabassey-imei-page [role="radiogroup"][aria-label="Service tier"] button[role="radio"]>p { margin:0; padding:0; }
.ogabassey-imei-page [role="radiogroup"][aria-label="Service tier"] button[role="radio"]>p:nth-of-type(1) { grid-column:1; grid-row:1; }
.ogabassey-imei-page [role="radiogroup"][aria-label="Service tier"] button[role="radio"]>p:nth-of-type(2) { grid-column:1; grid-row:2; }
.ogabassey-imei-page [role="radiogroup"][aria-label="Service tier"] button[role="radio"]>p:last-child { grid-column:2; grid-row:1 / span 2; align-self:center; }
.ogabassey-imei-page [role="radiogroup"][aria-label="Service tier"] button[aria-checked="true"] { border-color:var(--imei-accent); box-shadow:inset 0 0 0 1px var(--imei-accent); background:var(--imei-soft); }
.ogabassey-imei-page [role="radiogroup"][aria-label="Service tier"] button[role="radio"]>span { background:var(--imei-primary); color:var(--imei-primary-text); font-size:9px; }
.ogabassey-imei-page [role="radiogroup"][aria-label="Service tier"]>div>div[aria-hidden="true"] { display:none; }
.imei-checker-proof { max-width:none; margin-top:40px; }
.imei-checker-proof>h2 { text-align:left; font-size:1.5rem; letter-spacing:-.025em; margin-bottom:20px; }
.imei-checker-proof>div>div { background:var(--imei-card); border-color:var(--imei-line); padding:24px; border-radius:20px; box-shadow:none; }
.imei-checker-proof p { line-height:1.7; max-width:400px; }
.imei-checker-report { width:100%; max-width:1000px; margin-bottom:32px; }
.imei-checker-report>div:first-of-type { box-shadow:none; }
.imei-checker-report [class*="font-mono"] { overflow-wrap:anywhere; }
.imei-checker-report button { min-height:44px; }
.imei-checker-guidance>div { background:var(--imei-card); border-color:var(--imei-line); color:var(--imei-ink); }
.imei-checker-guidance p { color:var(--imei-muted); }
@media(min-width:768px) { .ogabassey-imei-content { padding-inline:24px; } }
@media(max-width:1023px) {
 .ogabassey-imei-page [role="radiogroup"][aria-label="Service tier"] { grid-template-columns:repeat(2,minmax(0,1fr)); }
}
@media(max-width:479px) {
 .imei-checker-identifier-panel { padding:18px; }
 .ogabassey-imei-page [role="tab"] { padding:10px; }
 .ogabassey-imei-page [role="radiogroup"][aria-label="Service tier"] { gap:12px; }
 .ogabassey-imei-page [role="radiogroup"][aria-label="Service tier"] button[role="radio"] { grid-template-columns:1fr; padding:14px; min-height:108px; }
 .ogabassey-imei-page [role="radiogroup"][aria-label="Service tier"] button[role="radio"]>p:last-child { grid-column:1; grid-row:3; margin-top:5px; }
}
@media(prefers-reduced-motion:reduce) { .ogabassey-imei-page * { transition-duration:0s!important; animation-duration:0s!important; } }
`;
