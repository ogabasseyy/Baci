const COMPARISON_TABLE_STYLES = `
.ogab-comparison {
  --comparison-paper: var(--store-background, #fff);
  --comparison-ink: var(--store-background-text, #24211f);
  --comparison-muted: color-mix(in srgb, var(--comparison-ink) 72%, var(--comparison-paper));
  --comparison-line: color-mix(in srgb, var(--comparison-ink) 15%, var(--comparison-paper));
  --comparison-soft: color-mix(in srgb, var(--comparison-paper) 96%, var(--comparison-ink));
  --comparison-image: light-dark(#f7f4f1, #ded8d3);
  --comparison-red: var(--store-primary, #c52228);
  --comparison-accent: color-mix(in srgb, var(--comparison-red) 65%, var(--comparison-ink));
  color: var(--comparison-ink);
  overflow-x: auto;
  padding-bottom: 12px;
  scrollbar-width: thin;
  scrollbar-color: var(--comparison-line) transparent;
}
.ogab-comparison :is(button,a,input):focus-visible,
.ogab-comparison:focus-visible { outline: 2px solid var(--comparison-accent); outline-offset: 3px; }
.ogab-comparison__table {
  min-width: 760px;
  border: 1px solid var(--comparison-line);
  border-radius: 20px;
  background: var(--comparison-paper);
}
.ogab-comparison__products,
.ogab-comparison__row {
  display: grid;
  grid-template-columns: minmax(140px, .8fr) repeat(3, minmax(0, 1fr));
}
.ogab-comparison__products { border-radius: 20px 20px 0 0; background: var(--comparison-soft); }
.ogab-comparison__product {
  position: relative;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: flex-end;
  gap: 8px;
  min-width: 0;
  min-height: 288px;
  padding: 42px 20px 20px;
  border-inline-start: 1px solid var(--comparison-line);
  background: var(--comparison-paper);
}
.ogab-comparison__product:last-child { border-start-end-radius: 20px; }
.ogab-comparison__current { grid-column-start: 2; }
.ogab-comparison__badge-wrap { position: absolute; top: 16px; inset-inline-start: 20px; }
.ogab-comparison__badge {
  display: inline-flex;
  border-radius: 6px;
  padding: 4px 7px;
  background: var(--comparison-soft);
  color: var(--comparison-muted);
  font-size: 11px;
  font-weight: 700;
}
.ogab-comparison__image {
  position: relative;
  width: 112px;
  height: 112px;
  flex-shrink: 0;
  margin-bottom: 8px;
  border-radius: 16px;
  background: var(--comparison-image);
}
.ogab-comparison__image img { object-fit: contain; padding: 10px; }
.ogab-comparison__name { font-size: 15px; font-weight: 750; line-height: 1.4; text-align: center; }
.ogab-comparison__name:hover { color: var(--comparison-accent); }
.ogab-comparison__price { font-size: 15px; font-weight: 750; font-variant-numeric: tabular-nums; }
.ogab-comparison__remove {
  display: grid;
  place-items: center;
  min-width: 44px;
  min-height: 44px;
  border-radius: 50%;
  color: var(--comparison-muted);
}
.ogab-comparison__product > .ogab-comparison__remove { position: absolute; inset-inline-end: 8px; top: 8px; }
.ogab-comparison__remove:hover { background: var(--comparison-soft); color: var(--comparison-accent); }
.ogab-comparison__empty { width: 100%; height: 100%; flex: 1; }
.ogab-comparison__add {
  display: flex;
  width: 100%;
  height: 100%;
  min-height: 208px;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 12px;
  border: 1px dashed var(--comparison-line);
  border-radius: 14px;
  padding: 16px;
  color: var(--comparison-muted);
}
.ogab-comparison__add:hover { border-color: var(--comparison-red); color: var(--comparison-accent); background: var(--comparison-soft); }
.ogab-comparison__add-icon { display: grid; place-items: center; width: 44px; height: 44px; border-radius: 14px; background: var(--comparison-soft); }
.ogab-comparison__add-label { font-size: 13px; font-weight: 650; line-height: 1.5; text-align: center; max-width: 180px; }
.ogab-comparison__summaries { grid-column: span 3; display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); }
.ogab-comparison__summary { padding: 20px; border-inline-start: 1px solid var(--comparison-line); }
.ogab-comparison__summary-item + .ogab-comparison__summary-item { margin-top: 14px; }
.ogab-comparison__summary-label { color: var(--comparison-muted); font-size: 12px; margin-bottom: 4px; }
.ogab-comparison__summary-value { font-size: 14px; font-weight: 650; }
.ogab-comparison__group { padding: 13px 20px; border-block: 1px solid var(--comparison-line); background: var(--comparison-soft); font-size: 13px; font-weight: 750; }
.ogab-comparison__label { padding: 16px 20px; color: var(--comparison-muted); font-size: 13px; font-weight: 650; }
.ogab-comparison__value { padding: 16px 20px; border-inline-start: 1px solid var(--comparison-line); font-size: 14px; line-height: 1.5; overflow-wrap: anywhere; }
.ogab-comparison__spec-row + .ogab-comparison__spec-row { border-top: 1px solid var(--comparison-line); }
.ogab-comparison__spec-row:hover { background: var(--comparison-soft); }
.ogab-comparison__search { position: absolute; inset: 0; z-index: 2; display: flex; flex-direction: column; padding: 12px; border-radius: inherit; background: var(--comparison-paper); }
.ogab-comparison__search-header { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-bottom: 8px; }
.ogab-comparison__search-title { font-size: 14px; font-weight: 750; }
.ogab-comparison__search-field { position: relative; }
.ogab-comparison__search-icon { position: absolute; left: 12px; top: 15px; color: var(--comparison-muted); }
.ogab-comparison__input { width: 100%; height: 44px; border: 1px solid var(--comparison-line); border-radius: 10px; padding: 8px 8px 8px 34px; background: var(--comparison-paper); color: var(--comparison-ink); font-size: 14px; }
.ogab-comparison__input::placeholder { color: var(--comparison-muted); }
.ogab-comparison__results { flex: 1; min-height: 0; overflow-y: auto; margin-top: 8px; }
.ogab-comparison__result { display: flex; width: 100%; align-items: center; gap: 8px; border-radius: 10px; padding: 8px 4px; text-align: start; }
.ogab-comparison__result:hover { background: var(--comparison-soft); }
.ogab-comparison__result-image { position: relative; flex-shrink: 0; width: 40px; height: 40px; background: var(--comparison-image); border-radius: 8px; }
.ogab-comparison__result-image img { object-fit: contain; padding: 3px; }
.ogab-comparison__result-info { min-width: 0; }
.ogab-comparison__result-name { font-size: 12px; font-weight: 650; line-height: 1.4; overflow-wrap: anywhere; }
.ogab-comparison__result-price { margin-top: 3px; font-size: 12px; color: var(--comparison-muted); }
.ogab-comparison__message { padding: 24px 12px; color: var(--comparison-muted); text-align: center; font-size: 13px; }
.ogab-comparison__message[role="alert"] { color: var(--comparison-accent); }
@media (max-width: 767px) {
  .ogab-comparison__table { min-width: 690px; }
  .ogab-comparison__products, .ogab-comparison__row { grid-template-columns: 126px repeat(3, minmax(0, 1fr)); }
  .ogab-comparison__product { padding-inline: 12px; }
  .ogab-comparison__summary, .ogab-comparison__label, .ogab-comparison__value { padding: 14px 12px; }
}
`;

export function ComparisonTableStyles() {
  return (
    <style href="ogabassey-product-comparison" precedence="high">
      {COMPARISON_TABLE_STYLES}
    </style>
  );
}
