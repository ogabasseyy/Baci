import { describe, expect, it } from 'vitest';
import { SNOW_LAYERS } from './snow-layers';
import { SNOW_CSS } from './snow-styles';

describe('snow styles', () => {
  it('loops each layer by exactly one tile at its own speed', () => {
    SNOW_LAYERS.forEach(({ tile, speed }, index) => {
      expect(SNOW_CSS).toContain(
        `animation:oga-snow-fall-${index} ${(tile / speed).toFixed(2)}s linear infinite`
      );
      expect(SNOW_CSS).toContain(`100%{transform:translate3d(0,${tile}px,0)}`);
    });
  });

  it('animates only transform, with literal values', () => {
    const frames = SNOW_CSS.match(/@keyframes[^\n]+/g) ?? [];
    expect(frames).toHaveLength(SNOW_LAYERS.length);
    for (const frame of frames) {
      expect(frame).not.toContain('var(');
      const properties = [...frame.matchAll(/\{([a-z-]+):/g)].map((m) => m[1]);
      expect(new Set(properties)).toEqual(new Set(['transform']));
    }
  });

  it('lets taps through and hides itself under reduced motion', () => {
    expect(SNOW_CSS).toMatch(/\.oga-snow\{[^}]*pointer-events:none/);
    expect(SNOW_CSS).toContain(
      '@media (prefers-reduced-motion: reduce){.oga-snow,.oga-snow-stop{display:none}}'
    );
  });

  it('stacks below storefront modals and drawers, which start at z 50', () => {
    const layers = [...SNOW_CSS.matchAll(/z-index:(\d+)/g)].map((m) =>
      Number(m[1])
    );
    expect(layers).toHaveLength(2);
    expect(Math.max(...layers)).toBeLessThan(50);
  });

  it('takes the stop button and lights from the shop theme', () => {
    const chrome = SNOW_CSS.match(/\.oga-snow-(stop|lights)\{position[^}]*\}/g) ?? [];
    expect(chrome).toHaveLength(2);
    for (const rule of chrome) {
      expect(rule).toContain('var(--store-primary)');
      expect(rule).not.toMatch(/#[0-9a-f]{3}|rgb/i);
    }
  });

  it('keeps the stop button raised while the cart checkout bar can show', () => {
    // The cart bar is fixed to the bottom below 64rem (1024px).
    expect(SNOW_CSS).toContain(
      '@media (min-width: 64rem){.oga-snow-stop{bottom:16px}}'
    );
    expect(SNOW_CSS).not.toContain('min-width: 768px');
  });

  it('uses white flakes in dark mode and keeps ice blue in light mode', () => {
    expect(SNOW_CSS).toContain('--oga-snow-color:rgb(148 190 232 / 0.9)');
    expect(SNOW_CSS).toContain(
      '.dark .oga-snow,.storefront-dark .oga-snow{--oga-snow-color:rgb(255 255 255 / 0.85)}'
    );
    expect(SNOW_CSS).toContain(
      '@media (prefers-color-scheme: dark){:root:not(.light) .storefront-mode-system .oga-snow,:root:not(.light) .oga-snow:not(.storefront-light *){--oga-snow-color:rgb(255 255 255 / 0.85)}}'
    );
    expect(SNOW_CSS).toContain(
      '.light .oga-snow,.storefront-light .oga-snow{--oga-snow-color:rgb(148 190 232 / 0.9)}'
    );
  });
});
