export const swapPageStyles = `
.ogabassey-swap-page,.ogabassey-swap-dialog,.ogabassey-swap-preparation {
  --swap-paper: var(--store-background, var(--store-swap-paper-default, #fffaf6));
  --swap-ink: var(--store-background-text, var(--store-swap-ink-default, #2b211c));
  --swap-card: color-mix(in srgb, var(--swap-paper) 97%, var(--swap-ink));
  --swap-soft: color-mix(in srgb, var(--swap-paper) 92%, var(--swap-ink));
  --swap-muted: color-mix(in srgb, var(--swap-ink) 74%, var(--swap-paper));
  --swap-line: var(--store-border, color-mix(in srgb, var(--swap-ink) 16%, var(--swap-paper)));
  --swap-primary: var(--store-primary, var(--store-swap-primary-default, #c82b30));
  --swap-primary-text: var(--store-primary-text, var(--store-swap-primary-text-default, #ffffff));
  --swap-primary-hover: color-mix(in srgb, var(--swap-primary) 86%, var(--swap-ink));
  --swap-accent: color-mix(in srgb, var(--store-accent, var(--swap-primary)) 76%, var(--swap-ink));
  --swap-green: color-mix(in srgb, var(--store-swap-sustainability-tint, #27804b) 60%, var(--swap-ink));
  --swap-green-surface: color-mix(in srgb, var(--swap-paper) 90%, var(--store-swap-sustainability-tint, #27804b));
  --swap-green-border: color-mix(in srgb, var(--swap-paper) 78%, var(--store-swap-sustainability-tint, #27804b));
  --swap-overlay: color-mix(in srgb, var(--store-overlay, var(--swap-ink)) 48%, transparent);
  --swap-shadow: color-mix(in srgb, var(--swap-ink) 18%, transparent);
  color:var(--swap-ink); background:var(--swap-paper);
}
.ogabassey-swap-page { padding:28px 16px 24px; }
.ogabassey-swap-page :is(h1,h2,h3,p),.ogabassey-swap-dialog :is(h3,p) { margin:0; }
.ogabassey-swap-page :is(h1,h2,h3) { letter-spacing:-.035em; text-wrap:balance; }
.ogabassey-swap-page h1 { font-size:clamp(1.8rem,3vw,2.5rem); font-weight:800; line-height:1.1; }
.swap-page-heading { display:flex; align-items:center; gap:14px; margin-bottom:28px; }
.swap-page-mark { display:grid; place-items:center; width:50px; height:50px; border-radius:16px; background:var(--swap-primary); color:var(--swap-primary-text); flex-shrink:0; }
.swap-eyebrow { font-size:.69rem; text-transform:uppercase; letter-spacing:.13em; font-weight:750; color:var(--swap-muted); line-height:1.7; }
.swap-page-heading .swap-eyebrow { margin-bottom:4px; }
.swap-hero { display:grid; grid-template-columns:minmax(0,1.35fr) minmax(0,1fr); overflow:hidden; border:1px solid var(--swap-line); border-radius:28px; background:var(--swap-card); }
.swap-hero-copy { padding:clamp(26px,4vw,64px); align-self:center; }
.swap-kicker { display:inline-flex; align-items:center; gap:8px; color:var(--swap-green); font-size:.75rem; font-weight:700; margin-bottom:22px; }
.swap-hero h2 { font-size:clamp(2.5rem,4.7vw,5rem); line-height:1.03; font-weight:800; margin-bottom:24px; }
.swap-hero h2 em { font-style:normal; color:var(--swap-accent); }
.swap-hero-copy>p { color:var(--swap-muted); line-height:1.75; max-width:470px; font-size:.95rem; margin-bottom:26px; }
.swap-button { display:inline-flex; gap:10px; justify-content:center; align-items:center; border-radius:13px; padding:14px 20px; min-height:48px; font-size:.875rem; font-weight:750; cursor:pointer; border:1px solid transparent; transition:background .15s,opacity .15s; text-align:center; }
.swap-button--primary { background:var(--swap-primary); color:var(--swap-primary-text); }
.swap-button--primary:hover { background:var(--swap-primary-hover); }
.swap-button--secondary { background:var(--swap-card); border-color:var(--swap-line); color:var(--swap-ink); }
.swap-button--secondary:hover { background:var(--swap-soft); }
.swap-button:disabled { opacity:.45; cursor:not-allowed; }
.swap-hero-copy .swap-hero-note { font-size:.72rem; margin-top:13px; margin-bottom:0; line-height:1.6; }
.swap-hero-panel { padding:36px; background:var(--swap-soft); display:flex; flex-direction:column; justify-content:center; align-items:center; text-align:center; border-left:1px solid var(--swap-line); }
.swap-device-illustration { position:relative; color:var(--swap-ink); margin:10px 0 22px; transform:rotate(-8deg); }
.swap-device-illustration>span { display:grid; place-items:center; position:absolute; right:-24px; bottom:4px; background:var(--swap-card); color:var(--swap-green); border:1px solid var(--swap-line); border-radius:50%; width:56px; height:56px; transform:rotate(8deg); }
.swap-hero-panel h3 { font-size:clamp(1.5rem,2.3vw,2rem); font-weight:750; margin-top:8px; line-height:1.15; }
.swap-panel-rule { width:48px; height:1px; background:var(--swap-line); margin:24px 0; }
.swap-hero-panel>p:not(.swap-eyebrow) { display:flex; gap:9px; align-items:center; color:var(--swap-muted); font-size:.75rem; line-height:1.6; margin-bottom:8px; }
.swap-process { padding-block:42px; }
.swap-section-heading { margin-bottom:20px; }
.ogabassey-swap-page h2:not(#swap-hero-title) { font-size:clamp(1.6rem,2.7vw,2.2rem); font-weight:780; line-height:1.15; }
.swap-section-heading h2 { margin-top:6px; }
.swap-process ol { list-style:none; padding:0; margin:0; display:grid; grid-template-columns:repeat(3,minmax(0,1fr)); gap:16px; }
.swap-process li { padding:26px; border:1px solid var(--swap-line); border-radius:20px; background:var(--swap-card); }
.swap-step-top { display:flex; justify-content:space-between; align-items:center; margin-bottom:32px; color:var(--swap-accent); }
.swap-step-top span { font-size:.8rem; font-weight:700; letter-spacing:.08em; }
.swap-process h3 { font-size:1.1rem; font-weight:750; margin-bottom:10px; }
.swap-process li p { font-size:.85rem; color:var(--swap-muted); line-height:1.7; max-width:360px; }
.swap-bottom-grid { display:grid; grid-template-columns:1.1fr 1fr; gap:20px; }
.swap-eligibility,.swap-reuse { border:1px solid var(--swap-line); border-radius:24px; padding:clamp(24px,3vw,42px); background:var(--swap-card); }
.swap-eligibility h2 { margin-top:8px; }
.swap-eligibility ul { margin:26px 0 20px; padding:0; list-style:none; }
.swap-eligibility li { display:flex; align-items:center; gap:14px; padding:13px 0; font-size:.9rem; border-bottom:1px solid var(--swap-line); }
.swap-eligibility li svg { color:var(--swap-green); flex-shrink:0; }
.swap-small { font-size:.75rem; color:var(--swap-muted); line-height:1.7; max-width:420px; }
.swap-reuse { background:var(--swap-green-surface); border-color:var(--swap-green-border); display:flex; flex-direction:column; align-items:flex-start; }
.swap-reuse>svg { color:var(--swap-green); margin-bottom:26px; }
.swap-reuse .swap-eyebrow { color:var(--swap-green); }
.swap-reuse h2 { margin-top:8px; margin-bottom:20px; }
.swap-reuse>p:not(.swap-eyebrow) { font-size:.875rem; line-height:1.8; color:var(--swap-muted); max-width:460px; }
.swap-reuse-footer { display:flex; align-items:center; gap:10px; margin-top:auto; padding-top:32px; font-size:.75rem; color:var(--swap-green); font-weight:650; }
.ogabassey-swap-dialog { border:1px solid var(--swap-line); border-radius:24px; padding:28px; width:calc(100% - 32px); max-height:calc(100dvh - 32px); overflow-y:auto; gap:24px; }
.ogabassey-swap-dialog [data-slot="dialog-title"],.ogabassey-swap-dialog h2 { color:var(--swap-ink); font-size:1.4rem; font-weight:750; padding-right:20px; }
.ogabassey-swap-dialog .swap-dialog-description { color:var(--swap-muted); font-size:.8rem; line-height:1.65; }
.ogabassey-swap-dialog>button:last-child { min-width:44px; min-height:44px; display:grid; place-items:center; top:12px; right:12px; }
.swap-modal-stack { display:grid; gap:18px; }
.swap-upload { display:flex; flex-direction:column; align-items:center; text-align:center; border:1px dashed var(--swap-line); background:var(--swap-soft); border-radius:18px; padding:24px 18px; gap:14px; }
.swap-upload>svg { color:var(--swap-accent); }
.swap-upload h3,.swap-observations h3 { font-size:1rem; font-weight:700; }
.swap-upload p,.swap-observations p { font-size:.8rem; color:var(--swap-muted); line-height:1.7; }
.swap-upload .swap-file { display:flex; align-items:center; justify-content:center; gap:6px; color:var(--swap-green); max-width:100%; overflow-wrap:anywhere; }
.swap-error { font-size:.8rem; color:var(--swap-accent); border:1px solid var(--swap-accent); padding:12px; border-radius:12px; }
.swap-analyzing { display:grid; justify-items:center; gap:20px; text-align:center; padding:32px 0; color:var(--swap-muted); }
.swap-analyzing svg { color:var(--swap-accent); }
.swap-analyzing h3 { color:var(--swap-ink); font-weight:750; }
.swap-analyzing p { font-size:.8rem; }
.swap-estimate { padding:22px; text-align:center; background:var(--swap-green-surface); border-radius:18px; color:var(--swap-green); }
.swap-estimate strong { display:block; font-size:2.3rem; font-weight:800; padding-block:8px; overflow-wrap:anywhere; }
.swap-estimate p { font-size:.75rem; }
.swap-result-details { display:grid; grid-template-columns:1fr 1fr; gap:16px; margin:0; }
.swap-result-details>div { border:1px solid var(--swap-line); border-radius:12px; padding:14px; min-width:0; }
.swap-result-details dt { font-size:.7rem; color:var(--swap-muted); margin-bottom:6px; }
.swap-result-details dd { font-size:.875rem; font-weight:700; margin:0; overflow-wrap:anywhere; }
.swap-observations ul { margin:12px 0; padding-left:18px; color:var(--swap-muted); font-size:.8rem; line-height:1.7; }
.ogabassey-swap-page :is(a,button):focus-visible,.ogabassey-swap-dialog :is(a,button,input):focus-visible { outline:3px solid var(--swap-accent); outline-offset:4px; }
.ogabassey-swap-preparation>div { background:var(--swap-card); border-color:var(--swap-line); color:var(--swap-ink); }
.ogabassey-swap-preparation p { color:var(--swap-muted); }
@media(min-width:768px) { .ogabassey-swap-page { padding:32px 24px 24px; } }
@media(max-width:767px) {
  .swap-hero { grid-template-columns:1fr; }
  .swap-hero-copy { padding:28px 24px; }
  .swap-hero-panel { border-left:0; border-top:1px solid var(--swap-line); padding:26px 24px; }
  .swap-device-illustration { margin:0 0 12px; }
  .swap-device-illustration>svg { width:64px; height:64px; }
  .swap-device-illustration>span { width:42px; height:42px; right:-20px; }
  .swap-hero-panel h3 { font-size:1.5rem; }
  .swap-panel-rule { margin:18px 0; }
  .swap-process ol,.swap-bottom-grid { grid-template-columns:1fr; }
  .swap-process { padding-block:32px; }
  .swap-process li { padding:22px; }
  .swap-step-top { margin-bottom:22px; }
  .ogabassey-swap-dialog { padding:24px 20px; }
}
@media(prefers-reduced-motion:reduce) { .ogabassey-swap-page *,.ogabassey-swap-dialog * { animation-duration:0s!important; transition-duration:0s!important; } }
`;
