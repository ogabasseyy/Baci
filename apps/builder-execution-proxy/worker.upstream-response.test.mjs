import assert from 'node:assert/strict';
import test from 'node:test';
import worker from './worker.mjs';
import {
  digest,
  env,
  iframeHeaders,
  key,
  opaqueCors,
  request,
  ticket,
  upstreamOrigin,
} from './worker.test-support.mjs';

test('forwards private output and browser Origin without caller credentials', async (t) => {
  const csp = "default-src 'none'; frame-ancestors https://usebaci.com";
  const fetch = t.mock.method(
    globalThis,
    'fetch',
    async () =>
      new Response('widget', {
        headers: {
          'Access-Control-Allow-Origin': 'null',
          'Cache-Control': 'public, max-age=300',
          'CDN-Cache-Control': 'public, max-age=300',
          'Content-Security-Policy': csp,
          'Content-Type': 'image/png',
          'X-Content-Type-Options': 'nosniff',
          'Cross-Origin-Resource-Policy': 'cross-origin',
          'Permissions-Policy': 'camera=*, microphone=*',
          'Referrer-Policy': 'unsafe-url',
          Vary: 'Authorization, Cookie',

          'Set-Cookie': 'forbidden=header',
          'X-Baci-Output-Digest': digest,
          'X-Baci-Execution-Origin-Key': key,
        },
      })
  );
  const path = `/resource/${ticket}/assets/logo`;
  const input = request(path, {
    headers: {
      ...opaqueCors('image'),
      Cookie: 'user=sensitive',
      Authorization: 'Bearer sensitive',
      'X-Baci-Execution-Origin-Key': 'caller-supplied',
      'X-Forwarded-Host': 'merchant.example',
    },
  });
  const output = await worker.fetch(input, env);
  const [url, init] = fetch.mock.calls[0].arguments;
  assert.equal(String(url), upstreamOrigin + path);
  assert.equal(init.method, 'GET');
  assert.equal(init.redirect, 'manual');
  assert.equal(init.cache, 'no-store');
  assert.equal(init.signal, input.signal);
  assert.deepEqual(Object.fromEntries(init.headers), {
    origin: 'null',
    'sec-fetch-dest': 'image',
    'sec-fetch-mode': 'cors',
    'sec-fetch-site': 'cross-site',
    'x-baci-execution-origin-key': key,
  });
  assert.equal(output.headers.get('Content-Security-Policy'), null);
  assert.equal(output.headers.get('Access-Control-Allow-Origin'), 'null');
  assert.equal(
    output.headers.get('Cross-Origin-Resource-Policy'),
    'cross-origin'
  );
  assert.equal(output.headers.get('Referrer-Policy'), 'no-referrer');
  assert.equal(output.headers.get('Vary'), 'Origin');
  assert.equal(
    output.headers.get('Permissions-Policy'),
    'camera=(), microphone=(), geolocation=(), payment=()'
  );
  assert.equal(output.headers.get('X-Baci-Output-Digest'), digest);
  assert.equal(output.headers.get('Cache-Control'), 'private, no-store');
  assert.equal(output.headers.get('CDN-Cache-Control'), null);
  assert.equal(output.headers.get('Set-Cookie'), null);
  assert.equal(output.headers.get('X-Baci-Execution-Origin-Key'), null);
  assert.equal(await output.text(), 'widget');
});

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

test('rejects subresources with an origin CORP policy that would block the sandbox', async (t) => {
  const fetch = t.mock.method(
    globalThis,
    'fetch',
    async () =>
      new Response('synthetic asset', {
        headers: {
          'Content-Type': 'image/png',
          'X-Content-Type-Options': 'nosniff',
          'Cross-Origin-Resource-Policy': 'same-origin',
        },
      })
  );
  const response = await worker.fetch(
    request(`/resource/${ticket}/assets/logo`, {
      headers: opaqueCors('image'),
    }),
    env
  );
  assert.equal(fetch.mock.callCount(), 1);
  assert.equal(response.status, 502);
  assert.equal(await response.text(), '');
});
test('fails closed on upstream redirects and transport errors', async (t) => {
  const fetch = t.mock.method(
    globalThis,
    'fetch',
    async () =>
      new Response('internal detail', {
        status: 307,
        headers: { Location: 'https://other.example/possible-secret' },
      })
  );
  const input = request(`/resource/${ticket}/app.js`, {
    headers: opaqueCors('script'),
  });
  const redirected = await worker.fetch(input, env);
  assert.equal(redirected.status, 502);
  assert.equal(redirected.headers.get('Location'), null);
  assert.equal(await redirected.text(), '');
  fetch.mock.mockImplementationOnce(() => {
    throw Error('private upstream failure');
  });
  const failed = await worker.fetch(input, env);
  assert.equal(failed.status, 502);
  assert.equal(await failed.text(), '');
});

test('distinguishes upstream capacity from auth denials without forwarding details', async (t) => {
  const fetch = t.mock.method(globalThis, 'fetch', () => {
    throw Error('unexpected request');
  });
  for (const [status, expected] of [
    [401, 502],
    [403, 502],
    [429, 503],
    [503, 503],
  ]) {
    fetch.mock.mockImplementationOnce(
      async () =>
        new Response('synthetic origin detail', {
          status,
          headers: { 'WWW-Authenticate': 'Bearer', 'Retry-After': '10' },
        })
    );
    const result = await worker.fetch(
      request(`/resource/${ticket}/app.js`, { headers: opaqueCors('script') }),
      env
    );
    assert.equal(result.status, expected);
    assert.equal(await result.text(), '');
    assert.equal(result.headers.get('WWW-Authenticate'), null);
    assert.equal(result.headers.get('Retry-After'), null);
  }
});
test('serves private documents only with the expected sandbox and preview embedder', async (t) => {
  const contentSecurityPolicy =
    "default-src 'none'; script-src https://baci-builder-output.ogabassey-ai.workers.dev; style-src https://baci-builder-output.ogabassey-ai.workers.dev 'unsafe-inline'; img-src https://baci-builder-output.ogabassey-ai.workers.dev; font-src https://baci-builder-output.ogabassey-ai.workers.dev; connect-src 'none'; worker-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors https://builder-mcp.usebaci.com; sandbox allow-scripts";
  const fetch = t.mock.method(
    globalThis,
    'fetch',
    async () =>
      new Response('synthetic HTML', {
        headers: {
          'Content-Type': 'text/html; charset=utf-8',
          'X-Content-Type-Options': 'nosniff',
          'Content-Security-Policy': contentSecurityPolicy,
          'Cross-Origin-Embedder-Policy': 'credentialless',
          'Referrer-Policy': 'unsafe-url',
          Vary: '*',
        },
      })
  );
  const path = `/resource/${ticket}/index.html`;
  const accepted = await worker.fetch(
    request(path, { headers: iframeHeaders }),
    env
  );
  assert.equal(accepted.status, 200);
  assert.equal(accepted.headers.get('Referrer-Policy'), 'no-referrer');
  assert.equal(accepted.headers.get('Vary'), 'Origin');
  assert.equal(
    accepted.headers.get('Content-Security-Policy'),
    contentSecurityPolicy
  );
  assert.equal(
    accepted.headers.get('Cross-Origin-Embedder-Policy'),
    'credentialless'
  );
  assert.equal(await accepted.text(), 'synthetic HTML');
  for (const policy of [
    contentSecurityPolicy.replace("connect-src 'none'", 'connect-src https:'),
    contentSecurityPolicy.replace(
      'script-src https://baci-builder-output.ogabassey-ai.workers.dev',
      'script-src https:'
    ),
    contentSecurityPolicy.replace(
      'img-src https://baci-builder-output.ogabassey-ai.workers.dev',
      'img-src data:'
    ),
    "default-src 'none'",
    'sandbox allow-scripts allow-same-origin',
    'sandbox allow-scripts; sandbox allow-scripts',
    'sandbox allow-scripts',
    'sandbox allow-scripts; frame-ancestors *',
    'sandbox allow-scripts; frame-ancestors https://builder-mcp.usebaci.com https://unrelated.example',
    'sandbox allow-scripts; frame-ancestors https://builder-mcp.usebaci.com; frame-ancestors *',
  ]) {
    fetch.mock.mockImplementationOnce(
      async () =>
        new Response('synthetic HTML', {
          headers: {
            'Content-Type': 'text/html',
            'X-Content-Type-Options': 'nosniff',
            'Content-Security-Policy': policy,
            'Cross-Origin-Embedder-Policy': 'credentialless',
          },
        })
    );
    const denied = await worker.fetch(
      request(path, { headers: iframeHeaders }),
      env
    );
    assert.equal(denied.status, 502);
    assert.equal(await denied.text(), '');
  }
  fetch.mock.mockImplementationOnce(
    async () =>
      new Response('synthetic HTML', {
        headers: {
          'Content-Type': 'text/html',
          'X-Content-Type-Options': 'nosniff',
          'Content-Security-Policy': contentSecurityPolicy,
        },
      })
  );
  assert.equal(
    (await worker.fetch(request(path, { headers: iframeHeaders }), env)).status,
    502
  );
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
