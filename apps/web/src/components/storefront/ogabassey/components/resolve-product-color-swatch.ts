import { normalizeHexColor } from './normalize-hex-color';

const SWATCH_COLOR_RULES: ReadonlyArray<
  readonly [pattern: RegExp, swatchHex: string]
> = [
  [/\b(black|obsidian|graphite)\b/, '#1f2937'],
  [/\bmidnight\b/, '#1e293b'],
  [/\b(white|starlight|porcelain)\b/, '#f8fafc'],
  [/\b(silver|platinum)\b/, '#cbd5e1'],
  [/\borange\b/, '#f97316'],
  [/\byellow\b/, '#eab308'],
  [/\b(pink|rose)\b/, '#ec4899'],
  [/\b(gold|desert)\b/, '#d97706'],
  [/\b(blue|pacific|ultramarine|navy|sierra)\b/, '#2563eb'],
  [/\b(purple|violet|lavender)\b/, '#7c3aed'],
  [/\b(green|mint|teal)\b/, '#16a34a'],
  [/\b(red|coral)\b/, '#dc2626'],
  [/\b(natural|titanium|grey|gray)\b/, '#9ca3af'],
];

/** Resolves a vivid circular swatch dot hex for PDP color pills. */
export function resolveProductColorSwatchHex(
  name: string,
  explicitValue?: string
): string {
  const hex = normalizeHexColor(explicitValue);
  if (hex) return hex;

  const lower = name.toLowerCase();
  for (const [pattern, swatchHex] of SWATCH_COLOR_RULES) {
    if (pattern.test(lower)) return swatchHex;
  }
  return '#a1a1aa';
}
