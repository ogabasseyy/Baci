import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const here = dirname(fileURLToPath(import.meta.url));
export const TEST_DIGEST = 'a'.repeat(64);
export const TEST_MERCHANT_ID = '11111111-1111-4111-8111-111111111111';

export async function bundleDispatchHarness(): Promise<string> {
  const result = await build({
    stdin: {
      contents: `
        import dispatchWorker from './worker.ts';
        const realFetch = globalThis.fetch;
        globalThis.fetch = async (input, init) => {
          const req = new Request(input, init);
          const u = new URL(req.url);
          if (u.hostname === 'placeholder.supabase.co') {
            const reqJson = await req.json();
            if (reqJson?.p_slug === 'disabled-custom') {
              return Response.json([{ custom_domain: 'disabled.example', edge_enabled: false }]);
            }
            return Response.json([{ custom_domain: null, edge_enabled: true }]);
          }
          if (u.hostname === 'orbit-gadgets.usebaci.com' || u.hostname === 'disabled-custom.usebaci.com') {
            if (u.pathname === '/blog/origin-down') throw new Error('DNS timeout');
            return Response.json(
              {
                proxiedUrl: req.url,
                method: req.method,
                bodyText: req.method === 'POST' ? await req.text() : null,
                cookie: req.headers.get('cookie'),
                auth: req.headers.get('authorization'),
                proxyToken: req.headers.get('x-baci-edge-proxy-token'),
                edgeVisitorIp: req.headers.get('x-baci-edge-visitor-ip'),
              },
              {
                status: 200,
                headers: {
                  'content-security-policy': "default-src *",
                  'set-cookie': 'origin=1',
                },
              }
            );
          }
          return realFetch(req);
        };
        export default {
          async fetch(request, env, ctx) {
            if (new URL(request.url).pathname === '/__test_seed_r2') {
              await env.RELEASE_ASSETS.put(
                'releases/${TEST_MERCHANT_ID}/${TEST_DIGEST}/assets/client.js',
                'console.log("hydrated");',
                { httpMetadata: { contentType: 'application/javascript' } }
              );
              return new Response('seeded', { status: 200 });
            }
            const fakeNamespace = {
              get(scriptName, _opts, dispatchOpts) {
                return {
                  async fetch(workerReq) {
                    const u = new URL(workerReq.url);
                    if (u.pathname === '/missing-category/missing-item') {
                      return new Response('<h1>404 Not Found</h1>', {
                        status: 404,
                        headers: {
                          'content-type': 'text/html; charset=utf-8',
                          'set-cookie': 'attempt=1',
                        },
                      });
                    }
                    return new Response(
                      JSON.stringify({
                        scriptName,
                        outbound: dispatchOpts?.outbound,
                        cookieHeader: workerReq.headers.get('cookie'),
                        supabaseAuthHeader: workerReq.headers.get('x-supabase-auth-token'),
                        proxyAuthHeader: workerReq.headers.get('proxy-authorization'),
                      }),
                      {
                        status: 200,
                        headers: {
                          'content-type': 'application/json; charset=utf-8',
                          'content-security-policy': "default-src * 'unsafe-eval'",
                          'set-cookie': 'leak=1',
                          'service-worker-allowed': '/',
                        },
                      }
                    );
                  },
                };
              },
            };
            return dispatchWorker.fetch(
              request,
              {
                ...env,
                STOREFRONT_PROD: fakeNamespace,
                STOREFRONT_PREVIEW: fakeNamespace,
              },
              ctx
            );
          },
        };
      `,
      resolveDir: here,
      loader: 'ts',
    },
    bundle: true,
    format: 'esm',
    platform: 'neutral',
    target: 'es2023',
    write: false,
  });
  return result.outputFiles[0]?.text ?? '';
}
