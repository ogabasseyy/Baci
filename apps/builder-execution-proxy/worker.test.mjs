import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import worker from './worker.mjs';

const executionOrigin = 'https://baci-builder-output.ogabassey-ai.workers.dev';
const upstreamOrigin = 'https://builder-output-origin.usebaci.com';
const key = 's'.repeat(43);
const env = { EXECUTION_ORIGIN_KEY: key };
const digest = 'a'.repeat(64);
const ticket = 'b'.repeat(64);
const opaqueOrigin = { Origin: 'null' };
const iframeHeaders = {
  'Sec-Fetch-Mode': 'navigate',
  'Sec-Fetch-Dest': 'iframe',
  'Sec-Fetch-Site': 'cross-site',
};

function opaqueCors(destination) {
  return {
    ...opaqueOrigin,
    'Sec-Fetch-Mode': 'cors',
    'Sec-Fetch-Dest': destination,
    'Sec-Fetch-Site': 'cross-site',
  };
}

function request(path, init) {
  return new Request(executionOrigin + path, init);
}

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
          'Permissions-Policy': 'payment=()',
          'Referrer-Policy': 'no-referrer',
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
    'x-baci-execution-origin-key': key,
  });
  assert.equal(output.headers.get('Content-Security-Policy'), csp);
  assert.equal(output.headers.get('Access-Control-Allow-Origin'), 'null');
  assert.equal(
    output.headers.get('Cross-Origin-Resource-Policy'),
    'cross-origin'
  );
  assert.equal(output.headers.get('Referrer-Policy'), 'no-referrer');
  assert.equal(output.headers.get('Permissions-Policy'), 'payment=()');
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
    ['assets/logo', 'image/png', 'image'],
    ['assets/catimg-0123456789abcdef01234567', 'image/jpeg', 'image'],
    ['assets/catimg-0123456789abcdef01234567-2', 'image/webp', 'image'],
    ['assets/catimg-0123456789abcdef01234567-3', 'image/avif', 'image'],
    ['assets/catimg-0123456789abcdef01234567-4', 'image/gif', 'image'],
    ['assets/font', 'font/woff2', 'font'],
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

test('denies alternate hosts, routes, query shapes and methods before an upstream request', async (t) => {
  const fetch = t.mock.method(globalThis, 'fetch', async () =>
    Response.error()
  );
  const file = `/resource/${ticket}/index.html`;
  const invalid = [
    new Request(`https://merchant.usebaci.com${file}`),
    request(file, { method: 'HEAD' }),
    request(file, { method: 'POST' }),
    request('/api'),
    request('/internal/owner/preview'),
    request('/upstream/callback'),
    request(`${file}?path=%2F`),
    request(`/resource/${ticket}/assets/foo%2Fbar`, {
      headers: opaqueCors('image'),
    }),
    request(`/resource/${ticket}/assets/logo-0123.png`, {
      headers: opaqueCors('image'),
    }),
    request(`/resource/${ticket}/assets/font.woff2`, {
      headers: opaqueCors('font'),
    }),
    request(`/resource/${ticket}/other.js`),
  ];
  for (const input of invalid) {
    assert.equal((await worker.fetch(input, env)).status, 404);
  }
  assert.equal(fetch.mock.callCount(), 0);
});

test('hides missing and malformed origin bindings behind the normal denial', async (t) => {
  const fetch = t.mock.method(
    globalThis,
    'fetch',
    async () => new Response(null, { status: 404 })
  );
  const input = request(`/resource/${ticket}/index.html`, {
    headers: iframeHeaders,
  });
  const denied = await worker.fetch(input, env);
  for (const secret of [undefined, 'wrong', '*']) {
    const response = await worker.fetch(input, {
      EXECUTION_ORIGIN_KEY: secret,
    });
    assert.equal(response.status, denied.status);
    assert.deepEqual([...response.headers], [...denied.headers]);
    assert.equal(await response.text(), '');
  }
  assert.equal(fetch.mock.callCount(), 1);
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

test('keeps private output CORS scoped to the opaque sandbox', async (t) => {
  const fetch = t.mock.method(
    globalThis,
    'fetch',
    async () =>
      new Response('synthetic', {
        headers: {
          'Access-Control-Allow-Origin': '*',
          'Content-Type': 'text/javascript',
          'X-Content-Type-Options': 'nosniff',
        },
      })
  );
  const file = `/resource/${ticket}/app.js`;
  const foreign = request(file, {
    headers: { Origin: 'https://foreign.test' },
  });
  assert.equal((await worker.fetch(foreign, env)).status, 404);
  assert.equal(fetch.mock.callCount(), 0);
  const privateOutput = await worker.fetch(
    request(file, { headers: opaqueCors('script') }),
    env
  );
  assert.equal(privateOutput.status, 200);
  assert.equal(privateOutput.headers.get('Access-Control-Allow-Origin'), null);
});
test('serves private documents only with the expected opaque sandbox policy', async (t) => {
  const contentSecurityPolicy = "default-src 'none'; sandbox allow-scripts";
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
        },
      })
  );
  const path = `/resource/${ticket}/index.html`;
  const accepted = await worker.fetch(
    request(path, { headers: iframeHeaders }),
    env
  );
  assert.equal(accepted.status, 200);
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
    "default-src 'none'",
    'sandbox allow-scripts allow-same-origin',
    'sandbox allow-scripts; sandbox allow-scripts',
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

test('rejects published output and launch shells before contacting the origin', async (t) => {
  const fetch = t.mock.method(globalThis, 'fetch', async () => new Response());
  for (const path of [
    `/published/example/${digest}/index.html`,
    `/published/example/${digest}/app.js`,
    `/launch/${ticket}`,
  ]) {
    assert.equal((await worker.fetch(request(path), env)).status, 404);
  }
  assert.equal(fetch.mock.callCount(), 0);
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

test('rejects asset requests without sandbox subresource context', async (t) => {
  const fetch = t.mock.method(
    globalThis,
    'fetch',
    async () =>
      new Response('synthetic', {
        headers: {
          'Content-Type': 'image/png',
          'X-Content-Type-Options': 'nosniff',
        },
      })
  );
  const file = `/resource/${ticket}/assets/logo`;
  for (const headers of [
    {},
    {
      'Sec-Fetch-Mode': 'navigate',
      'Sec-Fetch-Dest': 'document',
      'Sec-Fetch-Site': 'none',
    },
    {
      'Sec-Fetch-Mode': 'no-cors',
      'Sec-Fetch-Dest': 'script',
      'Sec-Fetch-Site': 'cross-site',
    },
    { 'Sec-Fetch-Mode': 'no-cors', 'Sec-Fetch-Dest': 'image' },
    {
      'Sec-Fetch-Mode': 'no-cors',
      'Sec-Fetch-Dest': 'image',
      'Sec-Fetch-Site': 'none',
    },
  ]) {
    assert.equal(
      (await worker.fetch(request(file, { headers }), env)).status,
      404
    );
  }
  assert.equal(fetch.mock.callCount(), 0);
});

test('admits GET browser subresources that omit Origin and keeps HEAD private', async (t) => {
  const fetch = t.mock.method(globalThis, 'fetch', () => Response.error());
  for (const [file, mime, destination] of [
    ['app.js', 'text/javascript', 'script'],
    ['app.css', 'text/css', 'style'],
    ['assets/logo', 'image/png', 'image'],
  ]) {
    const headers = {
      'Sec-Fetch-Mode': 'no-cors',
      'Sec-Fetch-Dest': destination,
      'Sec-Fetch-Site': 'cross-site',
    };
    const path = `/resource/${ticket}/${file}`;
    const denied = await worker.fetch(
      request(path, { method: 'HEAD', headers }),
      env
    );
    assert.equal(denied.status, 404);
    fetch.mock.mockImplementationOnce(
      async () =>
        new Response(new Uint8Array([1]), {
          headers: {
            'Content-Type': mime,
            'X-Content-Type-Options': 'nosniff',
            'Access-Control-Allow-Origin': 'null',
          },
        })
    );
    const allowed = await worker.fetch(request(path, { headers }), env);
    assert.equal(allowed.status, 200);
    assert.equal(allowed.headers.get('Access-Control-Allow-Origin'), null);
    assert.deepEqual(
      Object.fromEntries(fetch.mock.calls.at(-1).arguments[1].headers),
      {
        'x-baci-execution-origin-key': key,
      }
    );
  }
  assert.equal(fetch.mock.callCount(), 3);
});

test('rejects HTML reads outside cross-site iframe navigation', async (t) => {
  const fetch = t.mock.method(globalThis, 'fetch', async () => new Response());
  const path = `/resource/${ticket}/index.html`;
  for (const headers of [
    {},
    opaqueOrigin,
    {
      'Sec-Fetch-Mode': 'navigate',
      'Sec-Fetch-Dest': 'document',
      'Sec-Fetch-Site': 'none',
    },
    { 'Sec-Fetch-Mode': 'navigate', 'Sec-Fetch-Dest': 'iframe' },
    {
      'Sec-Fetch-Mode': 'navigate',
      'Sec-Fetch-Dest': 'iframe',
      'Sec-Fetch-Site': 'same-origin',
    },
    {
      'Sec-Fetch-Mode': 'cors',
      'Sec-Fetch-Dest': 'iframe',
      'Sec-Fetch-Site': 'cross-site',
    },
  ]) {
    assert.equal(
      (await worker.fetch(request(path, { headers }), env)).status,
      404
    );
  }
  assert.equal(fetch.mock.callCount(), 0);
});

test('requires matching Fetch Metadata even with an opaque Origin', async (t) => {
  const fetch = t.mock.method(
    globalThis,
    'fetch',
    async () =>
      new Response('synthetic', {
        headers: {
          'Content-Type': 'text/javascript',
          'X-Content-Type-Options': 'nosniff',
        },
      })
  );
  const path = `/resource/${ticket}/app.js`;
  for (const metadata of [
    {},
    {
      'Sec-Fetch-Mode': 'cors',
      'Sec-Fetch-Dest': 'font',
      'Sec-Fetch-Site': 'cross-site',
    },
    {
      'Sec-Fetch-Mode': 'cors',
      'Sec-Fetch-Dest': 'script',
      'Sec-Fetch-Site': 'same-origin',
    },
    {
      'Sec-Fetch-Mode': 'navigate',
      'Sec-Fetch-Dest': 'script',
      'Sec-Fetch-Site': 'cross-site',
    },
  ]) {
    const response = await worker.fetch(
      request(path, { headers: { ...opaqueOrigin, ...metadata } }),
      env
    );
    assert.equal(response.status, 404);
  }
  const corsWithoutOrigin = {
    'Sec-Fetch-Mode': 'cors',
    'Sec-Fetch-Dest': 'script',
    'Sec-Fetch-Site': 'cross-site',
  };
  assert.equal(
    (await worker.fetch(request(path, { headers: corsWithoutOrigin }), env))
      .status,
    404
  );
  assert.equal(fetch.mock.callCount(), 0);
});

test('keeps request-level telemetry disabled for ticket URLs', () => {
  const config = JSON.parse(
    readFileSync(new URL('./wrangler.jsonc', import.meta.url), 'utf8')
  );
  assert.equal(config.logpush, false);
  assert.equal(config.observability.enabled, false);
  assert.equal(config.observability.logs.enabled, false);
  assert.equal(config.observability.logs.invocation_logs, false);
  assert.equal(config.observability.traces.enabled, false);
  assert.equal(config.tail_consumers?.length ?? 0, 0);
});
