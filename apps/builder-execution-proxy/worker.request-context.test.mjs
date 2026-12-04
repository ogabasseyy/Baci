import assert from 'node:assert/strict';
import test from 'node:test';
import worker from './worker.mjs';
import {
  digest,
  env,
  iframeHeaders,
  key,
  opaqueCors,
  opaqueOrigin,
  request,
  ticket,
} from './worker.test-support.mjs';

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
test('does not forward a private resource when any Fetch Metadata header is absent', async (t) => {
  const fetch = t.mock.method(globalThis, 'fetch', () => Response.error());
  for (const name of Object.keys(iframeHeaders)) {
    const headers = new Headers(iframeHeaders);
    headers.delete(name);
    const result = await worker.fetch(
      request(`/resource/${ticket}/index.html`, { headers }),
      env
    );
    assert.equal(result.status, 404, name);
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
  assert.equal(denied.headers.get('Referrer-Policy'), 'no-referrer');
  assert.equal(denied.headers.get('X-Content-Type-Options'), 'nosniff');
  for (const secret of [
    undefined,
    'wrong',
    '*',
    `${key.slice(0, -1)}t`, // same decoded bytes with noncanonical pad bits
  ]) {
    const response = await worker.fetch(input, {
      EXECUTION_ORIGIN_KEY: secret,
    });
    assert.equal(response.status, denied.status);
    assert.deepEqual([...response.headers], [...denied.headers]);
    assert.equal(await response.text(), '');
  }
  assert.equal(fetch.mock.callCount(), 1);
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
          'Cross-Origin-Resource-Policy': 'cross-origin',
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
            'Cross-Origin-Resource-Policy': 'cross-origin',
          },
        })
    );
    const allowed = await worker.fetch(request(path, { headers }), env);
    assert.equal(allowed.status, 200);
    assert.equal(allowed.headers.get('Access-Control-Allow-Origin'), null);
    assert.deepEqual(
      Object.fromEntries(fetch.mock.calls.at(-1).arguments[1].headers),
      {
        'sec-fetch-dest': destination,
        'sec-fetch-mode': 'no-cors',
        'sec-fetch-site': 'cross-site',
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
