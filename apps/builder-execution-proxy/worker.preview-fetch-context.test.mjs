import assert from 'node:assert/strict';
import test from 'node:test';
import { hasPrivatePreviewFetchContext } from './worker.preview-fetch-context.mjs';

test('matches iframe, script, stylesheet, raster and font contexts across both ingresses', () => {
  for (const [resource, mode, dest, origin, expected] of [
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
  ]) {
    const values = {
      origin,
      'sec-fetch-mode': mode,
      'sec-fetch-site': 'cross-site',
      'sec-fetch-dest': dest,
    };
    assert.equal(
      hasPrivatePreviewFetchContext(resource, (name) => values[name]),
      expected,
      [resource, mode, dest, origin].join(' ')
    );
  }
});

test('rejects missing, same-site and ambiguous browser context', () => {
  for (const site of [undefined, 'same-site', 'cross-site, cross-site']) {
    const values = {
      'sec-fetch-mode': 'navigate',
      'sec-fetch-site': site,
      'sec-fetch-dest': 'iframe',
    };
    assert.equal(
      hasPrivatePreviewFetchContext('index.html', (name) => values[name]),
      false
    );
  }
});
