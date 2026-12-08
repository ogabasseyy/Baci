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
        import { CANONICAL_DRAFT_PROOF_MATERIAL } from './edge-override-constants.ts';
        import { signEdgeOverrideProofToken } from './edge-override-tokens.ts';
        const realFetch = globalThis.fetch;
        globalThis.fetch = async (input, init) => {
          const req = new Request(input, init);
          const u = new URL(req.url);
          if (u.hostname === 'placeholder.supabase.co') {
            const reqJson = await req.json();
            if (u.pathname.endsWith('/resolve_storefront_preview_routing')) {
              return Response.json([{ is_published: true }]);
            }
            if (reqJson?.p_slug === 'disabled-custom') {
              return Response.json([{ custom_domain: 'disabled.example', edge_enabled: false }]);
            }
            if (reqJson?.p_slug === 'unpublished-custom') {
              return Response.json([]);
            }
            if (reqJson?.p_merchant_id === '33333333-3333-4333-8333-333333333333') {
              return Response.json([{
                custom_domain: 'renamed.example',
                active_domains: ['renamed.example'],
                edge_enabled: false,
                merchant_slug: 'renamed-new',
              }]);
            }
            return Response.json([
              {
                custom_domain: 'orbit.example',
                active_domains: ['orbit.example'],
                edge_enabled: true,
              },
            ]);
          }
          if (
            u.hostname === 'orbit-gadgets.usebaci.com' ||
            u.hostname === 'disabled-custom.usebaci.com' ||
            u.hostname === 'renamed-new.usebaci.com'
          ) {
            if (u.pathname === '/blog/origin-down') throw new Error('DNS timeout');
            if (u.pathname === '/blog/html-fallback') {
              return new Response('<!doctype html><html><body><script>self.__next_f=[]</script><script>window.__unrelatedInline=1</script></body></html>', {
                status: 200,
                headers: {
                  'content-type': 'text/html; charset=utf-8',
                  'content-security-policy': "default-src 'self'; script-src 'self' 'unsafe-inline'",
                },
              });
            }
            if (u.pathname === '/api/blog/preview') {
              const draftProof = await signEdgeOverrideProofToken({
                kind: 'draft',
                merchantId: '${TEST_MERCHANT_ID}',
                credentialMaterial: CANONICAL_DRAFT_PROOF_MATERIAL,
                sharedSecret: req.headers.get('x-baci-edge-proxy-token') || '',
                expEpochSec: Math.floor(Date.now() / 1000) + 600,
              });
              const previewHeaders = new Headers({
                location: '/blog/' + (u.searchParams.get('slug') || 'post'),
              });
              previewHeaders.append(
                'set-cookie',
                '__prerender_bypass=minted-draft-secret; Path=/; HttpOnly; Secure; SameSite=Lax'
              );
              previewHeaders.append(
                'set-cookie',
                'baci-edge-draft=' + draftProof + '; Path=/; HttpOnly; Secure; SameSite=Lax'
              );
              return new Response(null, { status: 307, headers: previewHeaders });
            }
            if (u.pathname === '/api/storefront/auth/session') {
              const cookieIn = req.headers.get('cookie') || '';
              const authProof = await signEdgeOverrideProofToken({
                kind: 'auth',
                merchantId: '${TEST_MERCHANT_ID}',
                credentialMaterial: cookieIn,
                sharedSecret: req.headers.get('x-baci-edge-proxy-token') || '',
                expEpochSec: Math.floor(Date.now() / 1000) + 600,
              });
              const authHeaders = new Headers({
                'content-type': 'application/json; charset=utf-8',
              });
              authHeaders.append(
                'set-cookie',
                'baci-edge-auth=' + authProof + '; Path=/; HttpOnly; Secure; SameSite=Lax'
              );
              return new Response('{"authenticated":true}', {
                status: 200,
                headers: authHeaders,
              });
            }
            const resHeaders = new Headers({
              'content-security-policy': "default-src *",
            });
            resHeaders.append('set-cookie', 'origin=1');
            if (u.pathname === '/api/storefront/cart/bootstrap') {
              resHeaders.append(
                'set-cookie',
                'baci-cart-${TEST_MERCHANT_ID}=cp1.boot.sig; Path=/; HttpOnly; SameSite=Lax'
              );
            }
            return Response.json(
              {
                proxiedUrl: req.url,
                method: req.method,
                bodyText: req.method === 'POST' ? await req.text() : null,
                cookie: req.headers.get('cookie'),
                auth: req.headers.get('authorization'),
                ...(req.headers.get('origin')
                  ? { originHeader: req.headers.get('origin') }
                  : {}),
                proxyToken: req.headers.get('x-baci-edge-proxy-token'),
                edgeVisitorIp: req.headers.get('x-baci-edge-visitor-ip'),
              },
              {
                status: 200,
                headers: resHeaders,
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
              await env.RELEASE_ASSETS.put(
                'releases/${TEST_MERCHANT_ID}/${TEST_DIGEST}/assets/declared/hero-logo',
                new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2]),
                { httpMetadata: { contentType: 'image/png' } }
              );
              if (request.method === 'POST') {
                const objects = await request.json();
                for (const [k, v] of Object.entries(objects)) {
                  await env.RELEASE_ASSETS.put(k, JSON.stringify(v), {
                    httpMetadata: { contentType: 'application/json' },
                  });
                }
              }
              return new Response('seeded', { status: 200 });
            }
            const fakeNamespace = {
              get(scriptName, _opts, dispatchOpts) {
                return {
                  async fetch(workerReq) {
                    const u = new URL(workerReq.url);
                    if (
                      u.pathname === '/missing-category/missing-item' ||
                      u.pathname === '/products/missing-item'
                    ) {
                      return new Response('<h1>404 Not Found</h1>', {
                        status: 404,
                        headers: {
                          'content-type': 'text/html; charset=utf-8',
                          'set-cookie': 'attempt=1',
                        },
                      });
                    }
                    if (u.pathname === '/products/fizz-stream') {
                      return new Response(
                        '<!doctype html><html><body><script>$RC("B:0","S:0")</script><script>window.__arbitraryWorkerInline=1</script></body></html>',
                        {
                          status: 200,
                          headers: {
                            'content-type': 'text/html; charset=utf-8',
                          },
                        }
                      );
                    }
                    if (u.pathname === '/products/fizz-huge') {
                      const enc = new TextEncoder();
                      const meg = new Uint8Array(1024 * 1024).fill(0x61);
                      const largePayload = 'x'.repeat(600_000);
                      let step = 0;
                      const stream = new ReadableStream({
                        pull(c) {
                          if (step === 0) {
                            step += 1;
                            c.enqueue(enc.encode('<!doctype html><html><body>'));
                          } else if (step <= 9) {
                            step += 1;
                            c.enqueue(meg);
                          } else if (step === 10) {
                            step += 1;
                            c.enqueue(enc.encode('<scr'));
                          } else if (step === 11) {
                            step += 1;
                            c.enqueue(enc.encode('ipt>self.__next_f.push([1,"' + largePayload));
                          } else {
                            c.enqueue(enc.encode('"])</script><script nonce="evil">bad()</script></body></html>'));
                            c.close();
                          }
                        },
                      });
                      return new Response(stream, {
                        status: 200,
                        headers: {
                          'content-type': 'text/html; charset=utf-8',
                          'content-length': '12345678',
                          'content-encoding': 'identity',
                        },
                      });
                    }
                    if (u.pathname === '/products/cached-hero') {
                      const echoedUa = workerReq.headers.get('user-agent') || 'none';
                      const echoedCustom = workerReq.headers.get('x-custom-vary') || 'none';
                      return new Response(
                        '<!doctype html><html><body>ua=' + echoedUa + ';x=' + echoedCustom + '</body></html>',
                        {
                          status: 200,
                          headers: {
                            'content-type': 'text/html; charset=utf-8',
                            'cache-control': 'public, max-age=60, s-maxage=300',
                          },
                        }
                      );
                    }
                    if (u.pathname === '/_baci/assets/frame-error.abcdef012345.js') {
                      return new Response('console.error("frame-error");', {
                        status: 200,
                        headers: {
                          'content-type': 'application/javascript; charset=utf-8',
                          'cache-control': 'public, max-age=60, s-maxage=300',
                        },
                      });
                    }
                    return new Response(
                      JSON.stringify({
                        scriptName,
                        limits: dispatchOpts?.limits,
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
                          'clear-site-data': '"cookies", "storage"',
                          'access-control-allow-origin': '*',
                          'access-control-allow-credentials': 'true',
                          'strict-transport-security': 'max-age=0',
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
