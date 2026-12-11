import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import worker from './index.mjs';

describe('cloudflare-email-assets-worker', () => {
  it('serves existing email-assets objects with immutable caching and MIME type', async () => {
    const env = {
      EMAIL_ASSETS: {
        get: (key) => {
          assert.equal(key, 'email-assets/santa-hero.png');
          return Promise.resolve({
            body: 'png-bytes',
            httpEtag: '"etag-123"',
          });
        },
      },
    };

    const response = await worker.fetch(
      new Request('https://assets.ogabassey.com/email-assets/santa-hero.png'),
      env
    );

    assert.equal(response.status, 200);
    assert.equal(response.headers.get('content-type'), 'image/png');
    assert.equal(
      response.headers.get('cache-control'),
      'public, max-age=31536000, immutable'
    );
    assert.equal(response.headers.get('etag'), '"etag-123"');
    assert.equal(await response.text(), 'png-bytes');
  });

  it('returns empty body for HEAD requests', async () => {
    const env = {
      EMAIL_ASSETS: {
        get: async () => ({
          body: 'gif-bytes',
          httpEtag: '"etag-gif"',
        }),
      },
    };

    const response = await worker.fetch(
      new Request('https://assets.ogabassey.com/email-assets/hero.gif', {
        method: 'HEAD',
      }),
      env
    );

    assert.equal(response.status, 200);
    assert.equal(response.headers.get('content-type'), 'image/gif');
    assert.equal(await response.text(), '');
  });

  it('rejects non-GET/HEAD methods, paths outside email-assets/, and missing objects', async () => {
    const env = {
      EMAIL_ASSETS: {
        get: async () => null,
      },
    };

    const methodRes = await worker.fetch(
      new Request('https://assets.ogabassey.com/email-assets/hero.png', {
        method: 'POST',
      }),
      env
    );
    assert.equal(methodRes.status, 405);

    const forbiddenPathRes = await worker.fetch(
      new Request('https://assets.ogabassey.com/private/secret.png'),
      env
    );
    assert.equal(forbiddenPathRes.status, 404);

    const missingRes = await worker.fetch(
      new Request('https://assets.ogabassey.com/email-assets/missing.png'),
      env
    );
    assert.equal(missingRes.status, 404);
  });
});
