export const DEFAULT_RECEIPT_COLOR = '#1a1a2e';
const SAFE_HEX_COLOR = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/;

function expandShortHex(color: string): string {
  if (color.length !== 4) {
    return color;
  }

  const [, red, green, blue] = color;
  return `#${red}${red}${green}${green}${blue}${blue}`;
}

export function normalizeReceiptColor(
  value: string | null | undefined,
  fallback = DEFAULT_RECEIPT_COLOR
): string {
  const trimmed = value?.trim();
  if (trimmed && SAFE_HEX_COLOR.test(trimmed)) {
    return expandShortHex(trimmed);
  }

  const fallbackTrimmed = fallback.trim();
  if (SAFE_HEX_COLOR.test(fallbackTrimmed)) {
    return expandShortHex(fallbackTrimmed);
  }

  return DEFAULT_RECEIPT_COLOR;
}

/**
 * Picks high-contrast foreground text (`#ffffff` or `#0f172a`) for a normalized
 * hex background using relative luminance (WCAG 2.1).
 */
export function getReceiptContrastColor(hex: string): '#ffffff' | '#0f172a' {
  const normalized = normalizeReceiptColor(hex);
  const r = Number.parseInt(normalized.slice(1, 3), 16) / 255;
  const g = Number.parseInt(normalized.slice(3, 5), 16) / 255;
  const b = Number.parseInt(normalized.slice(5, 7), 16) / 255;
  const toLinear = (c: number) =>
    c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  const luminance =
    0.2126 * toLinear(r) + 0.7152 * toLinear(g) + 0.0722 * toLinear(b);
  return luminance > 0.42 ? '#0f172a' : '#ffffff';
}
