import { expect, it } from 'vitest';
import { connectionStyles, shopPaths } from './connection-design';

it('keeps the inline broker artwork self-contained and safe for SVG attributes', () => {
  expect(shopPaths.length).toBeGreaterThan(0);
  for (const [fill, path] of shopPaths) {
    expect(fill).toMatch(/^#[a-f0-9]{6}$/i);
    expect(path).toMatch(/^M[0-9aAcChHlLmMqQsStTvVzZ., +-]+$/);
  }
  expect(connectionStyles).not.toMatch(/<\/style|@import|url\s*\(/i);
});

it('offers keyboard focus indicators and limits animation to motion opt-in', () => {
  expect(connectionStyles).toContain(':focus-visible');
  const motion = connectionStyles.indexOf(
    '@media(prefers-reduced-motion:no-preference)'
  );
  expect(motion).toBeGreaterThan(0);
  expect(connectionStyles.slice(0, motion)).not.toMatch(/animation\s*:/);
});
