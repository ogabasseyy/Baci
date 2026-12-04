// Route-scoped presentation only. Semantic result tones remain distinct from
// merchant action colors; the committed hero keeps its measured typography.
export const imeiCheckerPageStyles = `
.ogabassey-imei-page {
  --imei-paper: light-dark(#fcfbf9,#141414);
  --imei-card: light-dark(#ffffff,#1d1d1d);
  --imei-soft: light-dark(#f5f3f0,#252525);
  --imei-ink: light-dark(#25211e,#f6f3f0);
  --imei-muted: light-dark(#69635d,#c4bdb6);
  --imei-line: light-dark(#e7e2dc,#3a3835);
  --imei-accent: light-dark(#a22125,#ffb0a8);
  --store-background: var(--imei-card);
  --store-surface: var(--imei-card);
  --store-text: var(--imei-ink);
  --store-foreground: var(--imei-ink);
  --store-background-text: var(--imei-ink);
  --store-muted-text: var(--imei-muted);
  --store-icon-muted: var(--imei-muted);
  --store-muted-surface: var(--imei-soft);
  --store-border: var(--imei-line);
  --store-success-text: light-dark(#245934,#b0e4b4);
  --store-success-bg: light-dark(#eaf0e5,#263329);
  --store-success-border: light-dark(#cddfc6,#455f46);
  --store-danger-text: light-dark(#a22125,#ffb0a8);
  --store-danger-bg: light-dark(#fff0ec,#40251f);
  --store-danger-border: light-dark(#e9bfb8,#7c4b43);
  --store-warning-text: light-dark(#745316,#f1d18f);
  --store-warning-bg: light-dark(#faf0d9,#3b3020);
  --store-warning-border: light-dark(#e2c990,#75613a);
  --store-accent-bg: light-dark(#eaf0f5,#253440);
  --store-accent: light-dark(#285679,#b2d8f4);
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
.imei-checker-identifier-panel form button { min-height:52px; background:#c82b30; color:#fff; border-radius:12px; box-shadow:none; }
.imei-checker-identifier-panel form button:hover { background:#aa2026; }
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
.ogabassey-imei-page [role="radiogroup"][aria-label="Service tier"] button[role="radio"]>span { background:#a22125; color:#fff; font-size:9px; }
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
