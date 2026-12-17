import { expect, it } from 'vitest';
import { mobileStory } from './mobile-story';

it('inherits the storefront palette and escapes the title', () => {
  const source = mobileStory('A & <B>', null, '');
  expect(source).toContain('A &amp; &lt;B&gt;');
  expect(source).toContain('radial-gradient');
  expect(source).toContain('currentColor');
  expect(source).not.toMatch(/#[a-f0-9]{6}|\bcolor:/i);
  expect(() => mobileStory('{bad}', null, '')).toThrow('INVALID_COPY');
});
it.each([
  'top',
  'bottom',
] as const)('preserves %s artwork placement and explicit accent', (placement) => {
  const source = mobileStory(
    'News',
    {
      layout: 'editorial',
      accent: '#123456',
      image: 'none',
      note: 'News',
      placement,
    },
    '<div data-baci-banner=""><strong>Note</strong></div>'
  );
  expect(source.includes('radial-gradient')).toBe(false);
  expect(source).toContain('#123456');
  expect(source).toContain('textAlign:"center"');
  expect(source.indexOf('data-baci-banner') < source.indexOf('<h1')).toBe(
    placement === 'top'
  );
});
