import { describe, expect, it } from 'vitest';
import { writeMerchantPreviewGrantIndex } from './wfp-preview-grant-index';
import {
  createCloudflareR2StoragePort,
  createCloudflareR2StoragePortFromEnv,
} from './wfp-r2-storage-port';

const ACCOUNT_ID = '17f9bcc57406cccc35f867a0545fa5ed';

describe('createCloudflareR2StoragePort', () => {
  it('signs PUT, GET, and DELETE requests with AWS SigV4 against Cloudflare R2 and caches Content-Type metadata', async () => {
    const objects = new Map<string, { bytes: Uint8Array; ct: string }>();
    const seenRequests: Array<{
      url: string;
      method: string;
      auth: string;
      amzDate: string;
      sha256: string;
      ct: string | null;
    }> = [];

    const fetchImpl: typeof fetch = async (input, init) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      const headers = new Headers(init?.headers);
      seenRequests.push({
        url,
        method,
        auth: headers.get('authorization') ?? '',
        amzDate: headers.get('x-amz-date') ?? '',
        sha256: headers.get('x-amz-content-sha256') ?? '',
        ct: headers.get('content-type'),
      });
      const key = decodeURIComponent(
        new URL(url).pathname.replace(/^\/baci-storefront-releases\//, '')
      );
      if (method === 'PUT') {
        const buf = init?.body as ArrayBuffer;
        objects.set(key, {
          bytes: new Uint8Array(buf),
          ct: headers.get('content-type') ?? 'application/octet-stream',
        });
        return new Response(null, { status: 200 });
      }
      if (method === 'GET') {
        const found = objects.get(key);
        if (!found) return new Response('NoSuchKey', { status: 404 });
        return new Response(found.bytes.slice().buffer, {
          status: 200,
          headers: { 'content-type': found.ct },
        });
      }
      if (method === 'DELETE') {
        objects.delete(key);
        return new Response(null, { status: 204 });
      }
      return new Response(null, { status: 405 });
    };

    const port = createCloudflareR2StoragePortFromEnv({
      env: {
        CLOUDFLARE_ACCOUNT_ID: ACCOUNT_ID,
        R2_ACCESS_KEY_ID: 'r2-key-id-123',
        R2_SECRET_ACCESS_KEY: 'r2-secret-key-456',
      },
      fetchImpl,
      now: () => new Date('2026-12-08T12:00:00.000Z'),
    });

    const jsBytes = new TextEncoder().encode('export default 42;');
    await port.putR2Object(
      'releases/m-1/previews/abc/assets/client.js',
      jsBytes,
      'application/javascript; charset=utf-8'
    );
    expect(seenRequests[0]?.url).toBe(
      `https://${ACCOUNT_ID}.r2.cloudflarestorage.com/baci-storefront-releases/releases/m-1/previews/abc/assets/client.js`
    );
    expect(seenRequests[0]?.auth).toMatch(
      /^AWS4-HMAC-SHA256 Credential=r2-key-id-123\/20261208\/auto\/s3\/aws4_request, SignedHeaders=content-type;host;x-amz-content-sha256;x-amz-date, Signature=[a-f0-9]{64}$/
    );

    const fetched = await port.getR2Object(
      'releases/m-1/previews/abc/assets/client.js'
    );
    expect(new TextDecoder().decode(fetched ?? new Uint8Array())).toBe(
      'export default 42;'
    );
    expect(
      port.getR2ObjectContentType?.(
        'releases/m-1/previews/abc/assets/client.js'
      )
    ).toBe('application/javascript; charset=utf-8');

    await port.deleteR2Object('releases/m-1/previews/abc/assets/client.js');
    expect(
      await port.getR2Object('releases/m-1/previews/abc/assets/client.js')
    ).toBeNull();
    expect(
      port.getR2ObjectContentType?.(
        'releases/m-1/previews/abc/assets/client.js'
      )
    ).toBeNull();
  });

  it('rejects traversal object keys and missing credentials fail-closed', async () => {
    expect(() =>
      createCloudflareR2StoragePortFromEnv({
        env: { CLOUDFLARE_ACCOUNT_ID: ACCOUNT_ID },
      })
    ).toThrow('WFP_R2_CREDENTIALS_MISSING');

    const port = createCloudflareR2StoragePort({
      accountId: ACCOUNT_ID,
      accessKeyId: 'ak',
      secretAccessKey: 'sk',
      fetchImpl: (async () =>
        new Response(null, { status: 200 })) as typeof fetch,
    });
    await expect(
      port.putR2Object(
        '../escape.json',
        new Uint8Array([1]),
        'application/json'
      )
    ).rejects.toThrow('WFP_R2_INVALID_OBJECT_KEY');
  });

  it('retries writeMerchantPreviewGrantIndex via ETag If-Match/If-None-Match when another process wins the first R2 PUT (HTTP 412)', async () => {
    const digestA = 'a'.repeat(64);
    const digestB = 'b'.repeat(64);
    const seenCond: Array<{
      ifMatch: string | null;
      ifNoneMatch: string | null;
    }> = [];
    const box: { obj: { bytes: Uint8Array; etag: string } | null } = {
      obj: null,
    };
    let simulate412OnFirstPut = true;

    const port = createCloudflareR2StoragePort({
      accountId: ACCOUNT_ID,
      accessKeyId: 'ak',
      secretAccessKey: 'sk',
      fetchImpl: (async (_u, init) => {
        const method = init?.method ?? 'GET';
        const h = new Headers(init?.headers);
        if (method === 'GET' || method === 'HEAD') {
          return box.obj
            ? new Response(
                method === 'HEAD' ? null : box.obj.bytes.slice().buffer,
                {
                  status: 200,
                  headers: {
                    'content-type': 'application/json; charset=utf-8',
                    etag: box.obj.etag,
                  },
                }
              )
            : new Response('NoSuchKey', { status: 404 });
        }
        seenCond.push({
          ifMatch: h.get('if-match'),
          ifNoneMatch: h.get('if-none-match'),
        });
        if (simulate412OnFirstPut) {
          simulate412OnFirstPut = false;
          box.obj = {
            bytes: new TextEncoder().encode(
              JSON.stringify({
                merchantId: '11111111-1111-4111-8111-111111111111',
                merchantSlug: 'orbit-gadgets',
                activeDigests: [digestA],
              })
            ),
            etag: '"etag-other-proc"',
          };
          return new Response(null, { status: 412 });
        }
        box.obj = {
          bytes: new Uint8Array(init?.body as ArrayBuffer),
          etag: '"etag-merged"',
        };
        return new Response(null, {
          status: 200,
          headers: { etag: '"etag-merged"' },
        });
      }) as typeof fetch,
    });

    await writeMerchantPreviewGrantIndex({
      merchantId: '11111111-1111-4111-8111-111111111111',
      merchantSlug: 'orbit-gadgets',
      buildDigest: digestB,
      getR2Object: port.getR2Object,
      getR2ObjectEtag: port.getR2ObjectEtag,
      putR2ObjectIfMatch: port.putR2ObjectIfMatch,
      writeJsonObject: async (k, v) =>
        port.putR2Object(
          k,
          new TextEncoder().encode(JSON.stringify(v)),
          'application/json; charset=utf-8'
        ),
    });

    expect(seenCond).toEqual([
      { ifMatch: null, ifNoneMatch: '*' },
      { ifMatch: '"etag-other-proc"', ifNoneMatch: null },
    ]);
    const finalGrant = JSON.parse(new TextDecoder().decode(box.obj?.bytes)) as {
      activeDigests: string[];
    };
    expect(finalGrant.activeDigests).toEqual([digestB, digestA]);
  });
});
