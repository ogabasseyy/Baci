/** Validates and expands a 3-digit or 6-digit hex color string into #rrggbb form. */
export function normalizeHexColor(value?: string): string | null {
  const trimmed = value?.trim();
  if (!trimmed || !/^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(trimmed)) {
    return null;
  }
  return trimmed.length === 4
    ? `#${trimmed[1]}${trimmed[1]}${trimmed[2]}${trimmed[2]}${trimmed[3]}${trimmed[3]}`
    : trimmed;
}
