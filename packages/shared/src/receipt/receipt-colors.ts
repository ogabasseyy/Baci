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

function relativeLuminance(hex: string): number {
  const normalized = normalizeReceiptColor(hex);
  const r = Number.parseInt(normalized.slice(1, 3), 16) / 255;
  const g = Number.parseInt(normalized.slice(3, 5), 16) / 255;
  const b = Number.parseInt(normalized.slice(5, 7), 16) / 255;
  const toLinear = (c: number) =>
    c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  return 0.2126 * toLinear(r) + 0.7152 * toLinear(g) + 0.0722 * toLinear(b);
}

function contrastRatio(lumA: number, lumB: number): number {
  const lighter = Math.max(lumA, lumB);
  const darker = Math.min(lumA, lumB);
  return (lighter + 0.05) / (darker + 0.05);
}

const WHITE_LUMINANCE = 1;
const DARK_SLATE_LUMINANCE = relativeLuminance('#0f172a');

/**
 * Picks whichever foreground (`#ffffff` or `#0f172a`) achieves the higher
 * WCAG 2.1 contrast ratio against the given normalized hex background.
 */
export function getReceiptContrastColor(hex: string): '#ffffff' | '#0f172a' {
  const bgLuminance = relativeLuminance(hex);
  const whiteContrast = contrastRatio(bgLuminance, WHITE_LUMINANCE);
  const darkContrast = contrastRatio(bgLuminance, DARK_SLATE_LUMINANCE);
  return darkContrast > whiteContrast ? '#0f172a' : '#ffffff';
}
