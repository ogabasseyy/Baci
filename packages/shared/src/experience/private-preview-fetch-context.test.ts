import { describe, expect, it } from 'vitest';
import { hasPrivatePreviewFetchContext } from './private-preview-fetch-context.mjs';

describe('hasPrivatePreviewFetchContext', () => {
  it.each([
    ['index.html', 'navigate', 'iframe', undefined, true],
    ['index.html', 'navigate', 'iframe', 'null', true],
    ['index.html', 'navigate', 'document', undefined, false],
    ['app.js', 'no-cors', 'script', undefined, true],
    ['app.css', 'cors', 'style', 'null', true],
    ['app.css', 'cors', 'style', undefined, false],
    ['assets/image', 'no-cors', 'image', undefined, true],
    ['assets/image', 'cors', 'image', 'null', true],
    ['assets/font', 'cors', 'font', 'null', true],
    ['assets/font', 'no-cors', 'font', 'null', false],
    ['assets/image', 'no-cors', 'image', 'https://example.invalid', false],
    ['app.js', 'cors', 'font', 'null', false],
  ] as const)('checks %s with mode %s, destination %s and origin %s', (resource, mode, destination, origin, expected) => {
    const headers = {
      origin,
      'sec-fetch-mode': mode,
      'sec-fetch-site': 'cross-site',
      'sec-fetch-dest': destination,
    };
    expect(
      hasPrivatePreviewFetchContext(resource, (name) => headers[name])
    ).toBe(expected);
  });

  it.each([
    { name: 'missing', site: undefined },
    { name: 'same-site', site: 'same-site' },
    { name: 'comma-joined', site: 'cross-site, cross-site' },
    { name: 'array-valued', site: ['cross-site'] },
  ])('rejects $name site metadata', ({ site }) => {
    const headers = {
      origin: undefined,
      'sec-fetch-mode': 'navigate',
      'sec-fetch-site': site,
      'sec-fetch-dest': 'iframe',
    };
    expect(
      hasPrivatePreviewFetchContext('index.html', (name) => headers[name])
    ).toBe(false);
  });
});
