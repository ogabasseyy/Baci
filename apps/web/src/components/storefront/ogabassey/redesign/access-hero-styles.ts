export const ACCESS_HERO_STYLES = `
.oa-search-slot{display:flow-root}
.oa-search-slot[data-docked=true]{block-size:var(--oa-search-slot-height)}
.oa-search-slot[data-docked=true]>search{position:fixed;top:var(--oa-search-top,0px);left:0;right:0;z-index:49;padding:8px 20px;background:var(--oa-paper);border-bottom:1px solid var(--oa-line);box-shadow:0 6px 16px #0000000d}
.oa-search-slot[data-docked=true] .oa-hero-search{margin:0 auto;min-height:54px;box-shadow:none}
.oa-search-slot[data-docked=true] .oa-search-submit{min-height:40px;padding-block:8px}
body:has([data-ogabassey-access-hero][data-search-placement]:not(.oa-hide-mobile)) .ogabassey-navbar__search-wrap{display:none}
@media(width > 767px){body:has([data-ogabassey-access-hero][data-search-placement].oa-hide-mobile) .ogabassey-navbar__search-wrap{display:none}}
.ogabassey-navbar[data-oa-search-docked=true]{transform:none}
@media(max-width:767px){.oa-search-slot[data-docked=true]>search{padding:8px 12px}}

.oa-hero-search{display:flex;align-items:center;gap:12px;width:min(100%,650px);min-height:68px;margin:26px auto 20px;padding:6px 7px 6px 22px;border:2px solid var(--oa-red);border-radius:999px;background:var(--oa-paper);box-shadow:0 5px 0 color-mix(in srgb,var(--oa-red) 9%,transparent);text-align:left}
.oa-hero-search .oa-search-icon{flex-shrink:0;color:var(--oa-ink);opacity:.65}.oa-hero-search input{flex:1;min-width:0;width:100%;padding:12px 0;font:inherit;font-size:16px;border:0;background:transparent;color:var(--oa-ink);outline:none}.oa-hero-search input::placeholder{color:color-mix(in srgb,var(--oa-ink) 62%,var(--oa-paper));opacity:1}.oa-hero-search:focus-within{outline:3px solid var(--oa-ink);outline-offset:4px}.oga-access .oa-search-submit{display:flex;align-items:center;justify-content:center;gap:12px;min-height:50px;padding:12px 24px;border:0;border-radius:999px;background:var(--oa-red);color:var(--store-primary-text,#fff);font-size:14px;font-weight:750;flex-shrink:0}.oa-hero-search-reserve{height:68px}
[data-search-placement] .oa-intro .oa-actions{gap:28px}[data-search-placement] .oa-hero-description{max-width:570px}[data-search-placement=above-description] .oa-hero-description{margin-top:24px;margin-bottom:12px}[data-search-placement=below-description] .oa-hero-description{margin-bottom:20px}[data-search-placement] .oa-intro .oa-note{margin-top:16px}
@media(max-width:767px){.oa-hero-search{min-height:60px;margin:24px auto 18px;padding:5px 5px 5px 14px;gap:8px}.oa-hero-search input{font-size:16px;padding:10px 0}.oa-hero-search .oa-search-icon{width:17px;height:17px}.oga-access .oa-search-submit{padding:10px 16px;min-height:46px;font-size:12px;gap:6px}.oa-search-submit svg{display:none}.oa-hero-search-reserve{height:60px}[data-search-placement] .oa-intro .oa-actions{gap:22px}[data-search-placement] .oa-hero-description{max-width:360px}}
@media(max-width:360px){.oa-hero-search{padding-left:12px;gap:6px}.oa-hero-search .oa-search-icon{display:none}.oa-hero-search input{font-size:16px}.oga-access .oa-search-submit{padding-inline:13px}}

/* Shared by the home hero and its streaming reserve. */
.oga-access{--oa-ink:var(--store-background-text,#171717);--oa-paper:var(--store-background,#fff);--oa-soft:var(--store-secondary,#f5f5f5);--oa-red:var(--store-primary,#c52228);--oa-line:color-mix(in srgb,var(--oa-ink) 18%,transparent);--oa-peach:color-mix(in srgb,var(--oa-paper) 89%,var(--store-hero-accent-tint,#f5ac79));--oa-mint:color-mix(in srgb,var(--oa-paper) 82%,#66b98c);--oa-yellow:color-mix(in srgb,var(--oa-paper) 75%,#f4c951);color:var(--oa-ink);background:var(--oa-paper);font-family:inherit}
.oga-access *{box-sizing:border-box}.oga-access a{color:inherit;text-decoration:none}.oga-access button{font:inherit;cursor:pointer}.oga-access :is(a,button):focus-visible{outline:3px solid var(--oa-ink);outline-offset:5px}.oga-access .lucide-leaf{color:color-mix(in srgb,#27804b 65%,var(--oa-ink))}.oa-wrap{max-width:1400px;margin:0 auto;padding:0 32px}.oa-kicker{font-size:11px;font-weight:750;letter-spacing:.12em;text-transform:uppercase;display:flex;align-items:center;gap:10px}.oa-kicker:before{content:'';width:7px;height:7px;border-radius:50%;background:currentColor;flex-shrink:0}
[data-ogabassey-access-hero]{background:var(--oa-peach);border-radius:0 0 36px 36px}.oa-hero{padding:50px 0 28px;position:relative}.oa-intro{text-align:center;position:relative;z-index:1}.oa-intro .oa-kicker{justify-content:center}.oa-intro h1,.oa-intro h2{font-size:clamp(66px,7.8vw,108px);line-height:.98;letter-spacing:-.065em;font-weight:800;margin:20px 0}.oa-intro em{font-style:normal;color:color-mix(in srgb,var(--oa-red) 78%,var(--oa-ink));position:relative}.oa-intro p{max-width:510px;font-size:16px;line-height:1.6;margin:24px auto;color:color-mix(in srgb,var(--oa-ink) 82%,var(--oa-paper))}.oa-actions{display:flex;flex-wrap:wrap;align-items:center;gap:20px}.oa-intro .oa-actions{justify-content:center}.oa-button{display:inline-flex;gap:28px;align-items:center;justify-content:space-between;min-height:48px;padding:15px 24px;border:0;border-radius:999px;background:var(--oa-red);color:var(--store-primary-text,#fff)!important;font-size:14px;font-weight:700}.oa-textlink{font-size:14px;font-weight:650;display:inline-flex;gap:12px;align-items:center;min-height:44px;border-bottom:1px solid var(--oa-line)}.oa-note{display:flex;align-items:center;gap:8px;font-size:12px;margin-top:20px}.oa-intro .oa-note{justify-content:center}.oa-scene{display:grid;grid-template-columns:1fr 1.12fr 1fr;gap:28px;align-items:center;max-width:1080px;margin:38px auto 0;min-height:315px}.oa-showcase{position:relative;border:1px solid var(--oa-line);border-radius:24px;background:var(--oa-paper);padding:20px;min-width:0;height:315px;display:flex;flex-direction:column;justify-content:space-between;box-shadow:0 8px 0 color-mix(in srgb,var(--oa-ink) 7%,transparent)}.oa-showcase-top{display:flex;justify-content:space-between;align-items:center;font-size:10px;letter-spacing:.06em;text-transform:uppercase}.oa-index{opacity:.6}.oa-product-art{height:200px;width:100%;position:relative;display:grid;place-items:center;border-radius:16px;overflow:hidden}.oa-product-art img{width:100%;height:100%;object-fit:contain;border-radius:12px}.oa-product-art picture{display:block;width:100%;height:100%}.oa-mobile-art{display:none}.oa-desktop-art{height:100%;width:100%;position:absolute;inset:0}.oa-product-bottom{position:relative;display:flex;justify-content:space-between;align-items:center;gap:14px;height:54px}.oa-product-bottom :is(h2,h3){font-size:18px;line-height:1.25;letter-spacing:-.03em;margin:0 0 4px;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}.oa-product-bottom p{font-size:13px;margin:0}.oa-circle{width:44px;height:44px;border:1px solid var(--oa-line);border-radius:50%;display:grid;place-items:center;flex-shrink:0;background:transparent;color:inherit}.oa-dream-card{transform:rotate(-6deg);padding:10px}.oa-handwritten{display:block;font-family:Georgia,serif;font-size:17px;font-style:italic;text-align:center;margin-bottom:18px}.oa-laptop-art{border:8px solid #273b35;border-radius:14px 14px 2px 2px;background:#c6e6cd;padding:12px 20px 20px;color:#16382a;position:relative;box-shadow:0 6px 0 #16382a}.oa-window-dots{letter-spacing:4px;font-size:14px;display:block;border-bottom:1px solid #7baf8d;padding-bottom:5px}.oa-laptop-art strong{display:block;font-size:38px;line-height:1.1;letter-spacing:-.05em;margin-top:12px}.oa-laptop-art em{font-style:normal;color:#23613d}.oa-cursor{position:absolute;right:14px;bottom:16px;font-size:70px;line-height:1;transform:rotate(-12deg);color:#e1ad39}.oa-laptop-base{height:14px;background:#607f70;border-radius:2px 2px 16px 16px;margin:0 -14px;box-shadow:0 3px 0 #273b35}.oa-scene-caption{font-size:11px;display:block;text-align:center;margin-top:22px;letter-spacing:.02em}.oa-possibility-card{display:flex;align-items:center;justify-content:center;flex-direction:column;gap:14px}.oa-sunburst{width:220px;height:220px;display:grid;place-content:center;text-align:center;background:#f4ce58;color:#292b1d;font-size:28px;font-weight:850;line-height:.97;letter-spacing:-.045em;transform:rotate(9deg);clip-path:polygon(50% 0,57% 10%,69% 4%,72% 17%,86% 14%,85% 28%,97% 31%,90% 43%,100% 50%,90% 57%,97% 69%,85% 72%,86% 86%,72% 83%,69% 96%,57% 90%,50% 100%,43% 90%,31% 96%,28% 83%,14% 86%,15% 72%,3% 69%,10% 57%,0 50%,10% 43%,3% 31%,15% 28%,14% 14%,28% 17%,31% 4%,43% 10%)}.oa-reuse-sticker{display:flex;align-items:center;gap:12px;background:var(--oa-mint);padding:12px 22px;border-radius:60px;border:1px solid var(--oa-line);transform:rotate(-7deg);font-size:13px;font-weight:650;line-height:1.3}.oa-empty-art{font-size:90px;font-weight:800;letter-spacing:-.08em;color:var(--oa-red)}
.oa-categories{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:12px;padding:0 0 30px}.oa-category{display:flex;align-items:center;justify-content:space-between;gap:12px;font-size:14px;font-weight:700;min-height:90px;padding:20px;border:1px solid var(--oa-line);border-radius:16px;background:var(--oa-paper)}.oa-category span:first-child{display:flex;align-items:center;gap:12px}.oa-category span>svg{width:36px;height:36px;stroke-width:1.5}.oa-categories>div:nth-child(2) .oa-category{background:var(--oa-mint)}.oa-categories>div:nth-child(3) .oa-category{background:var(--oa-yellow)}.oa-categories>div:nth-child(4) .oa-category{background:color-mix(in srgb,var(--oa-paper) 83%,#b4a0dd)}.oa-category>svg{flex-shrink:0}.oa-reserve{visibility:hidden;pointer-events:none}
.oa-benefits{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));list-style:none;padding:24px 0;margin:10px 0 26px;border-block:1px solid var(--oa-line)}.oa-benefits>li{padding:0 20px;border-right:1px solid var(--oa-line)}.oa-benefits>li:first-child{padding-left:0}.oa-benefits>li:last-child{border:0}.oa-benefit-top{display:flex;align-items:center;justify-content:space-between;margin-bottom:10px}.oa-benefit-top>span:last-child{font-size:10px;opacity:.6}.oa-benefit-icon{display:grid;place-items:center;width:32px;height:32px;color:var(--oa-ink)}.oa-benefits :is(h2,h3){font-size:14px;font-weight:750;line-height:1.4;margin:0 0 4px}.oa-benefits p{font-size:12px;line-height:1.6;margin:0}
@media(max-width:1000px) and (min-width:768px){.oa-scene{gap:20px}.oa-sunburst{width:180px;height:180px;font-size:25px}.oa-laptop-art strong{font-size:30px}.oa-category{padding:16px;font-size:12px}.oa-category span>svg{width:26px}.oa-intro h1,.oa-intro h2{font-size:82px}}
@media(max-width:767px){.oa-wrap{padding:0 20px}[data-ogabassey-access-hero]{border-radius:0 0 24px 24px}.oa-hero{padding:36px 0 18px}.oa-intro h1,.oa-intro h2{font-size:clamp(38px,11vw,72px);line-height:1.02;margin:20px -6px}.oa-kicker{font-size:9px;letter-spacing:.1em}.oa-intro p{font-size:14px;margin:20px auto;max-width:360px}.oa-actions{gap:14px}.oa-button{padding:13px 18px;font-size:12px;gap:14px;min-height:46px}.oa-textlink{font-size:12px}.oa-note{font-size:10px;gap:6px;margin-top:18px}.oa-scene{grid-template-columns:1fr;min-height:220px;margin-top:28px;max-width:420px}.oa-dream-card,.oa-possibility-card{display:none}.oa-showcase{height:220px;min-height:220px;padding:18px;display:grid;grid-template-columns:1fr 42%;grid-template-rows:24px 1fr;column-gap:12px;border-radius:20px}.oa-showcase-top{grid-column:1/-1;font-size:9px}.oa-product-art{grid-column:2;grid-row:2;height:150px}.oa-mobile-art{display:block;width:100%;height:100%;position:absolute;inset:0}.oa-desktop-art{display:none}.oa-product-bottom{grid-column:1;grid-row:2;flex-direction:column;align-items:start;justify-content:center;height:150px;gap:12px}.oa-product-bottom :is(h2,h3){font-size:17px;max-width:180px}.oa-product-bottom p{font-size:12px}.oa-categories{grid-template-columns:repeat(2,minmax(0,1fr));gap:10px;padding-bottom:24px}.oa-category{font-size:12px;padding:12px;min-height:70px;border-radius:12px}.oa-category span:first-child{gap:8px}.oa-category span>svg{width:24px;height:24px}.oa-category>svg{width:12px}.oa-benefits{grid-template-columns:repeat(2,minmax(0,1fr));margin:10px 0 20px;padding:0}.oa-benefits>li,.oa-benefits>li:first-child{padding:14px 12px}.oa-benefits>li:nth-child(2){border-right:0}.oa-benefits>li:nth-child(-n+2){border-bottom:1px solid var(--oa-line)}.oa-benefit-top{margin-bottom:6px}.oa-benefits :is(h2,h3){font-size:12px}.oa-benefits p{font-size:11px}.oa-benefit-icon{width:24px;height:24px}.oa-empty-art{font-size:60px}.oa-hide-mobile{display:none}}
.oa-hero{display:grid;gap:18px;align-items:center}
.oa-hero > *{min-width:0}
.oa-hero-illustration{width:100%;aspect-ratio:3}
.oa-hero-illustration img{display:block;width:100%;height:auto}
.oa-service-slot{--oa-service-height:75px;min-height:calc(var(--oa-service-height) + 16px);padding:8px;background:color-mix(in srgb,var(--oa-red) 35%,color-mix(in srgb,var(--oa-paper) 20%,var(--store-hero-service-slot-tint,#2b1416)));border-radius:19px}
.oa-service-nav{display:grid;grid-template-columns:repeat(8,minmax(0,1fr));gap:8px}
.oa-service-nav a{--oa-tile-fill:color-mix(in srgb,var(--oa-paper) 96%,var(--store-hero-accent-tint,#f5ac79));position:relative;isolation:isolate;display:flex;align-items:center;justify-content:center;flex-direction:column;gap:5px;height:var(--oa-service-height);padding:4px;min-width:0;background:var(--oa-tile-fill);border-radius:11px;font-size:clamp(11px,1.2vw,14px);font-weight:700;line-height:1.15;text-align:center}
.oa-service-nav a:hover{--oa-tile-fill:color-mix(in srgb,var(--oa-paper) 91%,var(--oa-service-color));text-decoration:underline;text-underline-offset:3px}
@supports (mask-image: radial-gradient(#000,#0000)){
  .oa-service-nav a{background:transparent}
  .oa-service-nav a::before{
    content:"";position:absolute;inset:0;z-index:-1;pointer-events:none;background:var(--oa-tile-fill);
    --oa-tile-lobe:radial-gradient(circle closest-side,#000 96%,#0000);
    mask:
      linear-gradient(#000 0 0) center/calc(100% - 8px) calc(100% - 8px) no-repeat,
      var(--oa-tile-lobe) left top/10px 10px round no-repeat,
      var(--oa-tile-lobe) left bottom/10px 10px round no-repeat,
      var(--oa-tile-lobe) left top/10px 10px no-repeat round,
      var(--oa-tile-lobe) right top/10px 10px no-repeat round;
  }
}
.oa-service-nav a:focus-visible{outline:2px solid var(--oa-ink);outline-offset:-3px}
.oa-service-nav [data-tone=red]{--oa-service-color:color-mix(in srgb,var(--oa-red) 62%,var(--oa-ink))}
.oa-service-nav [data-tone=amber]{--oa-service-color:color-mix(in srgb,var(--store-hero-tone-amber,#b86214) 62%,var(--oa-ink))}
.oa-service-nav [data-tone=green]{--oa-service-color:color-mix(in srgb,var(--store-hero-tone-green,#27804b) 62%,var(--oa-ink))}
.oa-service-nav [data-tone=blue]{--oa-service-color:color-mix(in srgb,var(--store-hero-tone-blue,#2f64bd) 62%,var(--oa-ink))}
.oa-service-icon{display:grid;place-items:center;width:31px;height:31px;color:var(--oa-service-color);background:color-mix(in srgb,var(--oa-service-color) 14%,transparent);border-radius:50%}
.oa-hero-actions{display:grid;justify-items:center;gap:9px}
.oa-hero-actions .oa-actions{justify-content:center}
.oa-hero-actions .oa-note{margin:0}
.oa-device-protection{scroll-margin-top:9rem;margin-top:1.75rem;padding:1.25rem;border:1px solid var(--oa-line);border-radius:1rem;background:var(--oa-soft)}
.oa-device-protection h3{font-size:1.125rem;margin:0 0 .4rem}
.oa-device-protection p{margin:0;max-width:68ch}
.oa-device-protection a{margin-top:.5rem}
#ways-to-own{scroll-margin-top:9rem}
@media(min-width:768px){
  .oa-hero{grid-template-columns:minmax(0,1fr) minmax(0,1.05fr);column-gap:32px;row-gap:22px}
  .oa-hero .oa-intro{grid-area:1/1;text-align:left}
  .oa-hero .oa-intro .oa-kicker{justify-content:flex-start}
  .oa-hero .oa-intro :is(h1,h2){font-size:clamp(42px,5.65vw,80px);margin-inline:0}
  .oa-hero .oa-hero-description,.oa-hero .oa-hero-search{margin-inline:0}
  .oa-hero-illustration{grid-area:1/2}
  .oa-service-slot,.oa-hero-actions,.oa-hero .oa-scene{grid-column:1/-1}
  .oa-hero .oa-scene{width:100%;margin:12px auto 0}
}
@media(max-width:767px){
  [data-ogabassey-access-hero]{background:var(--oa-peach)}
  [data-ogabassey-access-hero] .oa-hero{padding-top:28px;gap:12px}
  [data-ogabassey-access-hero] .oa-intro .oa-kicker{display:none}
  [data-ogabassey-access-hero] .oa-intro :is(h1,h2){margin:0 0 16px}
  [data-ogabassey-access-hero] .oa-intro .oa-hero-description{margin-block:0 2px}
  [data-ogabassey-access-hero] .oa-hero-search{margin-block:16px 0;box-shadow:none}
  [data-ogabassey-access-hero] .oa-hero-search:focus-within{box-shadow:none}
  .oa-service-slot{--oa-service-height:69px;min-height:calc(var(--oa-service-height) * 2 + 24px)}
  .oa-service-nav{grid-template-columns:repeat(4,minmax(0,1fr))}
  .oa-service-nav a{font-size:clamp(10px,2.8vw,13px)}
  .oa-service-nav a > span:last-child{display:grid;place-items:center;min-height:2.3em}
  .oa-service-icon{width:27px;height:27px}
  .oa-service-icon svg{width:16px;height:16px}
  .oa-hero .oa-scene{width:100%;margin-top:0}
}
@media(prefers-reduced-motion:no-preference){.oa-button,.oa-circle,.oa-category{transition:transform .18s ease}.oa-button:hover,.oa-circle:hover{transform:translateY(-2px)}.oa-category:hover{transform:translateY(-3px)}}
`;
