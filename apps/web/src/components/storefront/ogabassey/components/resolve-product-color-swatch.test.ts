import { describe, expect, it } from 'vitest';
import { resolveProductColorSwatchHex } from './resolve-product-color-swatch';

describe('resolveProductColorSwatchHex', () => {
  it('prefers normalized explicit hex values over name matching', () => {
    expect(resolveProductColorSwatchHex('Midnight Black', '#0f8')).toBe(
      '#00ff88'
    );
    expect(resolveProductColorSwatchHex('Unknown', '  #112233  ')).toBe(
      '#112233'
    );
  });

  it('falls back to name matching when explicitValue is absent or invalid', () => {
    expect(resolveProductColorSwatchHex('Obsidian Black')).toBe('#1f2937');
    expect(resolveProductColorSwatchHex('Midnight', 'not-a-hex')).toBe(
      '#1e293b'
    );
    expect(resolveProductColorSwatchHex('Starlight White')).toBe('#f8fafc');
    expect(resolveProductColorSwatchHex('Platinum Silver')).toBe('#cbd5e1');
    expect(resolveProductColorSwatchHex('Cosmic Orange')).toBe('#f97316');
    expect(resolveProductColorSwatchHex('Canary Yellow')).toBe('#eab308');
    expect(resolveProductColorSwatchHex('Rose Pink')).toBe('#ec4899');
    expect(resolveProductColorSwatchHex('Desert Gold')).toBe('#d97706');
    expect(resolveProductColorSwatchHex('Ultramarine Blue')).toBe('#2563eb');
    expect(resolveProductColorSwatchHex('Deep Purple')).toBe('#7c3aed');
    expect(resolveProductColorSwatchHex('Mint Green')).toBe('#16a34a');
    expect(resolveProductColorSwatchHex('Coral Red')).toBe('#dc2626');
    expect(resolveProductColorSwatchHex('Natural Titanium')).toBe('#9ca3af');
  });

  it('respects word boundaries and returns neutral zinc fallback for unknown names', () => {
    expect(resolveProductColorSwatchHex('Infrared')).toBe('#a1a1aa');
    expect(resolveProductColorSwatchHex('Champagne Mist')).toBe('#a1a1aa');
  });
});
