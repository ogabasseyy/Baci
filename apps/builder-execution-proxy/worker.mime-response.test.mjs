import assert from 'node:assert/strict';
import test from 'node:test';
import worker from './worker.mjs';
import {
  env,
  iframeHeaders,
  opaqueCors,
  request,
  ticket,
} from './worker.test-support.mjs';

test('preserves the allowed MIME types and nosniff', async (t) => {
  for (const [file, mime, destination] of [
    ['app.js', 'text/javascript; charset=utf-8', 'script'],
    ['app.css', 'text/css', 'style'],
    ['assets/a', 'image/png', 'image'],
    [`assets/${'a'.repeat(64)}`, 'image/png', 'image'],
    ['assets/catimg-fallback', 'image/png', 'image'],
    ['assets/catimg-fallback-2', 'image/png', 'image'],
    ['assets/catimg-0123456789abcdef01234567', 'image/jpeg', 'image'],
    ['assets/catimg-0123456789abcdef01234567-2', 'image/webp', 'image'],
    ['assets/catimg-0123456789abcdef01234567-3', 'image/avif', 'image'],
    ['assets/catimg-0123456789abcdef01234567-4', 'image/gif', 'image'],
    [`assets/${'b'.repeat(64)}`, 'font/woff2', 'font'],
  ]) {
    const fetch = t.mock.method(
      globalThis,
      'fetch',
      async () =>
        new Response('synthetic output', {
          headers: {
            'Content-Type': mime,
            'Access-Control-Allow-Origin': 'null',
            'X-Content-Type-Options': 'nosniff',
            'Cross-Origin-Embedder-Policy': 'credentialless',
            'Cross-Origin-Resource-Policy': 'cross-origin',
          },
        })
    );
    const response = await worker.fetch(
      request(`/resource/${ticket}/${file}`, {
        headers: opaqueCors(destination),
      }),
      env
    );
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('Access-Control-Allow-Origin'), 'null');
    assert.equal(response.headers.get('Content-Type'), mime);
    assert.equal(response.headers.get('X-Content-Type-Options'), 'nosniff');
    assert.equal(response.headers.get('Cross-Origin-Embedder-Policy'), null);
    fetch.mock.restore();
  }
});

test('rejects upstream success without the path-specific MIME and nosniff', async (t) => {
  const fetch = t.mock.method(globalThis, 'fetch', () => Response.error());
  for (const [file, mime, options, destination = 'image'] of [
    ['assets/logo', 'image/png', null],
    ['assets/logo', 'image/png', 'nosniff, nosniff'],
    ['assets/logo', 'text/html', 'nosniff'],
    ['assets/logo', 'image/svg+xml', 'nosniff'],
    ['assets/logo', 'application/octet-stream', 'nosniff'],
    ['assets/font', null, 'nosniff', 'font'],
    ['assets/font', 'font/woff2', 'nosniff', 'image'],
    ['assets/logo', 'image/png', 'nosniff', 'font'],
    ['app.js', 'text/css', 'nosniff', 'script'],
    [
      'app.js',
      'text/javascript; charset=utf-8, text/html',
      'nosniff',
      'script',
    ],
    ['app.css', 'text/javascript', 'nosniff', 'style'],
    ['index.html', 'text/html', null],
  ]) {
    const headers = new Headers({
      'Content-Security-Policy': "default-src 'none'; sandbox allow-scripts",
    });
    if (mime) headers.set('Content-Type', mime);
    if (options) headers.set('X-Content-Type-Options', options);
    fetch.mock.mockImplementationOnce(
      async () => new Response(new Uint8Array([1, 2, 3]), { headers })
    );
    const result = await worker.fetch(
      request(`/resource/${ticket}/${file}`, {
        headers:
          file === 'index.html' ? iframeHeaders : opaqueCors(destination),
      }),
      env
    );
    assert.equal(result.status, 502, `${file}: ${mime}, ${options}`);
    assert.equal(result.headers.get('Cache-Control'), 'private, no-store');
    assert.equal(result.headers.get('Content-Type'), null);
    assert.equal(await result.text(), '');
  }
});
