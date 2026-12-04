// Server-rendered with both the committed shell and standalone route fallbacks.
// Merchant tokens preserve the palette on storefronts that share these routes.
export function CompareRouteStyles() {
  return (
    <style href="storefront-comparison-editorial" precedence="high">{`
.compare-route{--compare-paper:var(--store-background,#fff);--compare-ink:var(--store-background-text,#171717);--compare-line:color-mix(in srgb,var(--compare-ink) 14%,transparent);--compare-soft:color-mix(in srgb,var(--compare-paper) 97%,var(--compare-ink));background:var(--compare-paper);color:var(--compare-ink)}
.compare-route .text-store-primary{color:color-mix(in srgb,var(--store-primary,#d62027) 70%,var(--compare-ink))}
.compare-route .compare-wrap{max-width:none;margin-inline:auto;padding-inline:24px}
.compare-route .compare-surface{border:1px solid var(--compare-line);border-radius:20px;background:var(--compare-paper);box-shadow:none}
.compare-route .compare-path{display:flex;flex-direction:column;justify-content:space-between;height:100%;padding:20px;border:1px solid var(--compare-line);border-radius:14px;background:var(--compare-soft);box-shadow:none;transition:border-color .18s,background-color .18s}
.compare-route .compare-path:hover{border-color:var(--store-primary,#555);background:var(--compare-paper);transform:none;box-shadow:none}
.compare-route .compare-path:focus-visible,.compare-route a:focus-visible{outline:2px solid var(--store-primary,#555);outline-offset:4px}
.compare-route .compare-badge{border-color:var(--compare-line);background:var(--compare-soft);color:var(--compare-ink)}
.compare-route .compare-section-heading{letter-spacing:-.035em}
.compare-route .compare-guide{border:1px solid var(--compare-line);border-radius:18px;background:var(--compare-soft)}
.compare-route .compare-matrix{border:1px solid var(--compare-line);border-radius:18px;background:var(--compare-paper);box-shadow:none}
.compare-route .compare-matrix table{width:100%;table-layout:fixed}
.compare-route .compare-matrix th,.compare-route .compare-matrix td{padding:16px 20px;overflow-wrap:anywhere}
.compare-route .compare-matrix thead{background:var(--compare-soft)}
.compare-route .compare-matrix thead th{font-size:14px;padding-block:20px}
.compare-route .compare-matrix thead th:first-child{width:24%}
.compare-route .compare-matrix th[scope=rowgroup]{background:var(--compare-soft);font-size:11px;letter-spacing:.1em;padding-block:12px}
.compare-route .compare-matrix tbody tr{border-color:var(--compare-line)}
.compare-route .compare-matrix tbody tr:hover{background:var(--compare-soft)}
@media(max-width:639px){.compare-route .compare-path{padding:16px}.compare-route .compare-matrix th,.compare-route .compare-matrix td{padding:14px 12px}.compare-route .compare-matrix thead th:first-child{width:28%}}
`}</style>
  );
}
