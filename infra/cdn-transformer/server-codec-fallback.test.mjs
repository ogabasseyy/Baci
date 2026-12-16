import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import path from 'node:path';
import test from 'node:test';

process.env.CDN_TRANSFORMER_AUTOSTART = 'false';

const { PUBLIC_ROOT } = await import('./config.mjs');
const { FALLBACK_IMAGE_CACHE_CONTROL } = await import('./http-helpers.mjs');
const { acceptAllowsMimeType } = await import('./request-parser.mjs');
const { handleImageRequest } = await import('./server.mjs');
const { ensureTransformed, isUnsupportedSourceCodecError } = await import(
  './transform-cache.mjs'
);

test('isUnsupportedSourceCodecError and acceptAllowsMimeType enforce RFC 9110 format checks', () => {
  assert.equal(
    isUnsupportedSourceCodecError(
      new Error(
        'heif: Invalid input: Unspecified: Bitstream not supported by this decoder (2.0)'
      )
    ),
    true
  );
  assert.equal(
    isUnsupportedSourceCodecError(
      Object.assign(new Error('Image transform timed out'), { statusCode: 504 })
    ),
    false
  );
  assert.equal(
    isUnsupportedSourceCodecError(new Error('ENOSPC: no space left on device')),
    false
  );

  assert.equal(acceptAllowsMimeType('', 'image/avif'), true);
  assert.equal(
    acceptAllowsMimeType('image/webp,*/*;q=0.8', 'image/avif'),
    true
  );
  assert.equal(
    acceptAllowsMimeType('image/avif,image/webp,*/*', 'image/avif'),
    true
  );
  assert.equal(
    acceptAllowsMimeType('image/webp,image/png,image/jpeg', 'image/avif'),
    false
  );
  assert.equal(
    acceptAllowsMimeType('image/avif;q=0,image/webp,*/*;q=0.8', 'image/avif'),
    false
  );
});

test('handleImageRequest serves bounded-TTL AVIF passthrough with Vary: Accept on auto or format=avif', async () => {
  const realSourcePath = path.join(
    PUBLIC_ROOT,
    'core-assets/products/thepoint-20261206-red-circle-v1/myyw3zm-a-7807cf261f.avif'
  );
  const sourceStat = { isFile: () => true, mtimeMs: 100, size: 3469 };
  const cacheMiss = Object.assign(new Error('ENOENT'), { code: 'ENOENT' });
  const servedCalls = [];
  const headCalls = [];
  const originalWarn = console.warn;
  console.warn = () => undefined;

  try {
    const deps = {
      buildCachePath: () => '/cache/missing.webp',
      ensureTransformed: () =>
        Promise.reject(
          new Error(
            `${realSourcePath}: bad seek to 3501\nheif: Invalid input: Unspecified: Bitstream not supported by this decoder (2.0)`
          )
        ),
      isUnsupportedSourceCodecError,
      pickFormat: () => 'webp',
      realpath: (filePath) =>
        filePath === PUBLIC_ROOT ? PUBLIC_ROOT : realSourcePath,
      sendImageHead: (_res, filePath, format, headerOpts) => {
        headCalls.push({ filePath, format, headerOpts });
      },
      serveFile: (_res, filePath, format, headerOpts) => {
        servedCalls.push({ filePath, format, headerOpts });
      },
      stat: (filePath) => {
        if (filePath === realSourcePath) {
          return sourceStat;
        }
        throw cacheMiss;
      },
    };

    const baseRequest = {
      absoluteSourcePath: realSourcePath,
      extension: '.avif',
      options: { fit: 'inside', format: 'auto', quality: 75, width: 640 },
      sourcePath:
        'core-assets/products/thepoint-20261206-red-circle-v1/myyw3zm-a-7807cf261f.avif',
    };

    await handleImageRequest(
      { headers: { accept: 'image/webp,*/*;q=0.8' }, method: 'GET' },
      {},
      baseRequest,
      deps
    );
    await handleImageRequest(
      { headers: { accept: 'image/avif' }, method: 'HEAD' },
      {},
      { ...baseRequest, options: { ...baseRequest.options, format: 'avif' } },
      deps
    );

    assert.deepEqual(servedCalls, [
      {
        filePath: realSourcePath,
        format: 'avif',
        headerOpts: {
          cacheControl: FALLBACK_IMAGE_CACHE_CONTROL,
          varyAccept: true,
        },
      },
    ]);
    assert.deepEqual(headCalls, [
      {
        filePath: realSourcePath,
        format: 'avif',
        headerOpts: {
          cacheControl: FALLBACK_IMAGE_CACHE_CONTROL,
          varyAccept: false,
        },
      },
    ]);
  } finally {
    console.warn = originalWarn;
  }
});

test('handleImageRequest refuses AVIF fallback when caller requested format=jpeg/webp or excluded AVIF in Accept', async () => {
  const realSourcePath = path.join(PUBLIC_ROOT, 'core-assets/source.avif');
  const sourceStat = { isFile: () => true, mtimeMs: 100, size: 2048 };
  const cacheMiss = Object.assign(new Error('ENOENT'), { code: 'ENOENT' });
  const codecError = new Error(
    'heif: Invalid input: Unspecified: Bitstream not supported by this decoder (2.0)'
  );
  const deps = {
    buildCachePath: () => '/cache/missing.jpeg',
    ensureTransformed: () => Promise.reject(codecError),
    isUnsupportedSourceCodecError,
    pickFormat: () => 'jpeg',
    realpath: (filePath) =>
      filePath === PUBLIC_ROOT ? PUBLIC_ROOT : realSourcePath,
    sendImageHead: () => undefined,
    serveFile: () => undefined,
    stat: (filePath) => {
      if (filePath === realSourcePath) {
        return sourceStat;
      }
      throw cacheMiss;
    },
  };

  for (const [reqHeaders, format] of [
    [{ accept: '*/*' }, 'jpeg'],
    [{ accept: '*/*' }, 'webp'],
    [{ accept: 'image/webp,image/png,image/jpeg' }, 'auto'],
    [{ accept: 'image/avif;q=0,image/webp,*/*;q=0.8' }, 'auto'],
  ]) {
    await assert.rejects(
      handleImageRequest(
        { headers: reqHeaders, method: 'GET' },
        {},
        {
          absoluteSourcePath: realSourcePath,
          extension: '.avif',
          options: { fit: 'inside', format, quality: 75, width: 640 },
          sourcePath: 'core-assets/source.avif',
        },
        deps
      ),
      codecError
    );
  }
});

test('ensureTransformed passes failOn=error to Sharp and ignores ENOENT temp unlink cleanup', async () => {
  let capturedSharpOptions;
  const warnings = [];
  const originalWarn = console.warn;
  console.warn = (...args) => {
    warnings.push(args);
  };

  try {
    const emitter = new EventEmitter();
    const fakeImage = Object.assign(emitter, {
      avif() {
        return this;
      },
      destroy() {
        return undefined;
      },
      jpeg() {
        return this;
      },
      png() {
        return this;
      },
      resize() {
        return this;
      },
      rotate() {
        return this;
      },
      toFile() {
        return Promise.reject(new Error('decode failed before temp file'));
      },
      webp() {
        return this;
      },
    });

    await assert.rejects(
      ensureTransformed(
        'source.avif',
        '/cache/failon-check.webp',
        { fit: 'inside', format: 'webp', quality: 75, width: 320 },
        'webp',
        {
          maxTransformSizeBytes: 25 * 1024 * 1024,
          mkdir: () => Promise.resolve(),
          rename: () => Promise.resolve(),
          sharpFactory: (_src, opts) => {
            capturedSharpOptions = opts;
            return fakeImage;
          },
          stat: () => Promise.resolve({ size: 1024 }),
          transformTimeoutMs: 1000,
          unlink: () =>
            Promise.reject(
              Object.assign(new Error('ENOENT'), { code: 'ENOENT' })
            ),
        }
      ),
      /decode failed before temp file/
    );

    assert.deepEqual(capturedSharpOptions, {
      animated: false,
      failOn: 'error',
    });
    assert.equal(warnings.length, 0);
  } finally {
    console.warn = originalWarn;
  }
});
