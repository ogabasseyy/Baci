import { describe, expect, it } from '@jest/globals';
import { darkTheme, lightTheme } from '@/constants/themes';
import { contrastRatio, parseHexColor } from '@/constants/wcagContrast';
import { getProductOptionChipColors } from './ProductOptionChip.styles';

function compositeRgbaOverHex(rgba: string, backgroundHex: string): string {
  const match = rgba.match(
    /^rgba\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*,\s*([\d.]+)\s*\)$/i
  );
  if (!match) {
    return rgba;
  }

  const fg = {
    r: Number(match[1]),
    g: Number(match[2]),
    b: Number(match[3]),
  };
  const alpha = Number(match[4]);
  const bg = parseHexColor(backgroundHex);
  const blend = (channelFg: number, channelBg: number) =>
    Math.round(channelFg * alpha + channelBg * 255 * (1 - alpha))
      .toString(16)
      .padStart(2, '0');

  return `#${blend(fg.r, bg.r)}${blend(fg.g, bg.g)}${blend(fg.b, bg.b)}`;
}

describe('getProductOptionChipColors', () => {
  it.each([
    { mode: 'light', theme: lightTheme },
    { mode: 'dark', theme: darkTheme },
  ] as const)('keeps WCAG AA contrast and primary border cue in $mode mode', ({
    theme,
  }) => {
    const selected = getProductOptionChipColors(theme, true);
    expect(selected.surface.borderColor).toBe(theme.primary);
    expect(
      contrastRatio(selected.label, selected.surface.backgroundColor)
    ).toBeGreaterThanOrEqual(4.5);

    const unselected = getProductOptionChipColors(theme, false);
    expect(unselected.surface.borderColor).toBe(theme.border);
    for (const backdrop of [theme.background, theme.card]) {
      const compositedSurface = compositeRgbaOverHex(
        unselected.surface.backgroundColor,
        backdrop
      );
      expect(
        contrastRatio(unselected.label, compositedSurface)
      ).toBeGreaterThanOrEqual(4.5);
    }
  });
});
