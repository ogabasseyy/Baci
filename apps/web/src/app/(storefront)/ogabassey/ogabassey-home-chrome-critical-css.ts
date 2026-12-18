/**
 * First-screen chrome geometry, delivered with the committed home shell.
 * No fonts, external URLs, menus or below-fold utilities. The full stylesheet
 * loads automatically after hydration; these component-layer declarations
 * match its geometry so arriving CSS does not move the header or navigation.
 */
export const OGABASSEY_HOME_HEADER_CHROME_CRITICAL_CSS = `
@layer theme, base, components, utilities;
@layer base{
@media all{
.ogabassey-storefront-shell{line-height:1.5}
.ogabassey-storefront-shell *,.ogabassey-storefront-shell *::before,.ogabassey-storefront-shell *::after{box-sizing:border-box}
.ogabassey-storefront-shell :where(h2,h3,p){margin:0}
.ogabassey-storefront-shell :where(a){color:inherit;text-decoration:none}
.ogabassey-storefront-shell :where(img,svg){display:block;max-width:100%}
.ogabassey-storefront-shell :where(button,input){font:inherit;border:0}
.ogabassey-storefront-shell button{background:transparent}
.ogabassey-storefront-shell .sr-only{clip-path:inset(50%);border-width:0;height:1px;margin:-1px;overflow:hidden;padding:0;position:absolute;white-space:nowrap;width:1px}
}
}
@layer components{
.ogabassey-storefront-shell,
.ogabassey-navbar{--ogabassey-brand:var(--store-primary,#d62027);--ogabassey-brand-text:var(--store-primary-text,var(--store-on-primary,#ffffff));--ogabassey-shell-background:var(--storefront-shell-background,#0f0f0f);--ogabassey-shell-text:var(--store-primary-text,#ffffff);--ogabassey-chrome-background:var(--ogabassey-shell-background);--ogabassey-chrome-text:var(--ogabassey-shell-text);--ogabassey-surface:var(--store-surface,var(--store-background,#ffffff));--ogabassey-surface-text:var(--store-background-text,#111827);--ogabassey-border:var(--store-border,color-mix(in srgb,var(--ogabassey-surface-text) 12%,transparent))}
.ogabassey-storefront-shell{background:var(--ogabassey-shell-background);color:var(--ogabassey-surface-text);display:flex;flex-direction:column;min-height:100vh;overflow-x:clip;position:relative}
.ogabassey-storefront-main{flex:1 1 auto}
.ogabassey-navbar{background:var(--store-background,#fff);border-bottom:1px solid var(--ogabassey-border);color:var(--ogabassey-surface-text);position:sticky;top:0;transform:translateY(-100%);z-index:50}
.ogabassey-navbar[data-visible="true"]{transform:translateY(0)}
.ogabassey-navbar__top{overflow:visible;position:relative;z-index:20}
.ogabassey-navbar__inner{position:relative;z-index:10}
.ogabassey-navbar__primary-row{align-items:center;display:flex;flex-direction:row;flex-wrap:wrap;gap:0.5rem;justify-content:space-between;padding:0.5rem 1rem 0.75rem}
.ogabassey-navbar__brand-row{align-items:center;display:flex;flex:1 1 auto;gap:0.75rem;justify-content:space-between;min-height:3rem;min-width:0}
.ogabassey-navbar__brand-group{align-items:center;display:flex;gap:0.75rem;min-width:0}
.ogabassey-navbar__menu-button{align-items:center;background:transparent;border:0;color:var(--ogabassey-surface-text);cursor:pointer;display:flex;flex:0 0 auto;height:2.75rem;justify-content:center;padding:0;width:2.75rem}
.ogabassey-navbar__menu-button svg{height:1.5rem;width:1.5rem}
.ogabassey-navbar__logo-link{align-items:center;color:var(--ogabassey-surface-text);cursor:pointer;display:flex;min-width:0;text-decoration:none}
.ogabassey-navbar__logo{height:2.25rem;max-width:clamp(4.5rem,calc(100vw - 15.5rem),18rem);width:auto}
.ogabassey-navbar__search-wrap{order:3;position:relative;width:100%;z-index:30}
.ogabassey-navbar-search{display:block;position:relative;width:100%}
.ogabassey-navbar-search .ogabassey-navbar-search__input,.ogabassey-navbar-search input{background:var(--ogabassey-surface);border:1px solid var(--ogabassey-border);border-radius:999px;box-sizing:border-box;color:var(--store-foreground,var(--ogabassey-surface-text));display:block;font-size:0.9375rem;height:2.75rem;outline:0;padding:0 1rem 0 2.75rem;width:100%}
.ogabassey-navbar-search__icon{color:color-mix(in srgb,var(--store-foreground,var(--ogabassey-surface-text,#111827)) 38%,transparent);height:1.25rem;left:1rem;pointer-events:none;position:absolute;top:50%;translate:0 -50%;width:1.25rem;z-index:20}
.ogabassey-navbar__desktop-actions{align-items:center;display:flex;flex:0 0 auto;gap:0.5rem;order:2;position:relative}
.ogabassey-navbar__icon-link{align-items:center;color:color-mix(in srgb,var(--ogabassey-surface-text) 80%,transparent);display:flex;height:2.75rem;justify-content:center;position:relative;text-decoration:none;width:2.75rem}
.ogabassey-navbar__cart-badge{align-items:center;background:var(--ogabassey-brand);border:1px solid var(--ogabassey-surface-text);border-radius:999px;color:var(--ogabassey-brand-text);display:flex;font-size:0.625rem;font-weight:800;height:1rem;justify-content:center;min-width:1rem;position:absolute;right:0.0625rem;top:0.0625rem;transform:scale(0)}
.ogabassey-navbar__cart-badge[data-visible="true"]{transform:scale(1)}
.ogabassey-navbar-secondary{background:inherit;display:none;position:relative;z-index:10}
.ogabassey-navbar-secondary__inner{padding:0 1.5rem;position:relative;z-index:10}
.ogabassey-navbar-secondary__list{align-items:center;display:flex;gap:1.5rem;height:3rem}
@media (min-width:768px){
.ogabassey-navbar__primary-row{align-items:center;flex-direction:row;flex-wrap:nowrap;gap:0.75rem;padding:0.75rem 1.5rem}
.ogabassey-navbar__brand-row{flex:0 0 auto;width:auto}
.ogabassey-navbar__brand-group{gap:1rem}
.ogabassey-navbar__logo{max-width:min(72vw,18rem)}
.ogabassey-navbar__search-wrap{flex:1 1 auto;margin-left:auto;margin-right:auto;max-width:42rem;order:0;width:auto}
.ogabassey-navbar-search .ogabassey-navbar-search__input,.ogabassey-navbar-search input{height:3rem}
.ogabassey-navbar__desktop-actions{align-items:center;display:flex;flex:0 0 auto;gap:1.25rem;order:0}
.ogabassey-navbar-secondary{display:block}
}
}`.trim();

export const OGABASSEY_HOME_FOOTER_CHROME_CRITICAL_CSS = `@layer components{
.ogabassey-ad-slot-frame{max-width:100%;width:var(--ad-slot-w)}
.ogabassey-ad-slot{flex:0 0 auto;height:var(--ad-slot-h);max-width:100%;min-width:min(100%,var(--ad-slot-w));width:min(100%,var(--ad-slot-w))}
.ogabassey-navbar-secondary__category{position:relative}
.ogabassey-navbar-secondary__button,.ogabassey-navbar-secondary__link{align-items:center;background:transparent;border:0;color:color-mix(in srgb,var(--ogabassey-surface-text) 78%,transparent);cursor:pointer;display:flex;font-size:0.875rem;font-weight:600;gap:0.5rem;padding:0.25rem;text-decoration:none;white-space:nowrap}
.ogabassey-navbar-secondary__divider{background:var(--ogabassey-border);height:1rem;width:1px}
@media (min-width:768px){
.ogabassey-ad-slot-frame{width:var(--ad-slot-w-lg)}
.ogabassey-ad-slot{height:var(--ad-slot-h-lg);min-width:min(100%,var(--ad-slot-w-lg));width:min(100%,var(--ad-slot-w-lg))}
}
}`.trim();

export const OGABASSEY_HOME_CHROME_CRITICAL_CSS = `${OGABASSEY_HOME_HEADER_CHROME_CRITICAL_CSS}\n${OGABASSEY_HOME_FOOTER_CHROME_CRITICAL_CSS}`;
