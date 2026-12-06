import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  configureImeiVercelPrerenderBypass,
  verifyImeiVercelPrerenderBypass,
} from './imei-vercel-prerender-bypass';

const documents = [
  'imei-check',
  'imei-check/sim-lock',
  'imei-check/blacklist',
  'imei-check/phone-model',
  'imei-check/icloud',
  'imei-check/samsung',
  'imei-check/tecno-infinix-itel',
  'swap',
  'repairs',
];
const utilityUrls = new Set([
  'https://ogabassey.com/swap',
  'https://ogabassey.com/repairs',
]);
const prerender = {
  expiration: 300,
  fallback: {
    type: 'FileFsRef',
    mode: 33188,
    fsPath: 'imei-check.prerender-fallback.html',
  },
  initialHeaders: { 'x-nextjs-prerender': '1' },
  experimentalBypassFor: [
    { type: 'header', key: 'user-agent', value: 'Googlebot' },
  ],
  allowHeader: ['host', 'x-matched-path'],
};

describe('Ogabassey IMEI Vercel prerender bypass', () => {
  it.each([
    ['CLI file reference', prerender.fallback],
    ['Build Output API filename', 'imei-check.prerender-fallback.html'],
  ])('preserves framework behavior with a %s fallback', (_format, fallback) => {
    const output = mkdtempSync(join(tmpdir(), 'imei-vercel-'));
    const artifacts = documents.map((doc) =>
      join(output, 'functions', 'ogabassey.com', `${doc}.prerender-config.json`)
    );
    const flight = join(
      output,
      'functions',
      'ogabassey.com',
      'imei-check.rsc.prerender-config.json'
    );
    try {
      const config = { ...prerender, fallback };
      const original = JSON.stringify(config);
      for (const path of [...artifacts, flight]) {
        mkdirSync(dirname(path), { recursive: true });
        writeFileSync(path, original);
      }

      const lastArtifact = artifacts[artifacts.length - 1];
      rmSync(lastArtifact);
      expect(() => configureImeiVercelPrerenderBypass(output)).toThrow(
        'ENOENT'
      );
      for (const path of artifacts.slice(0, -1)) {
        expect(readFileSync(path, 'utf8')).toBe(original);
      }
      for (const invalidFallback of [
        null,
        '',
        '  ',
        { type: 'FileFsRef' },
        { type: 'FileFsRef', fsPath: '' },
        { type: 'FileFsRef', fsPath: '  ' },
      ]) {
        writeFileSync(
          lastArtifact,
          JSON.stringify({ ...config, fallback: invalidFallback })
        );
        expect(() => configureImeiVercelPrerenderBypass(output)).toThrow(
          'Unexpected Next.js prerender config shape'
        );
        for (const path of artifacts.slice(0, -1)) {
          expect(readFileSync(path, 'utf8')).toBe(original);
        }
      }
      writeFileSync(lastArtifact, original);

      expect(configureImeiVercelPrerenderBypass(output)).toBe(9);
      expect(configureImeiVercelPrerenderBypass(output)).toBe(9);
      expect(readFileSync(flight, 'utf8')).toBe(original);

      const configs = artifacts.map((path) =>
        JSON.parse(readFileSync(path, 'utf8'))
      );
      const [patched] = configs;
      for (const config of configs) {
        expect(config).toEqual(patched);
      }
      expect(patched).toMatchObject({
        ...config,
        experimentalBypassFor: [
          prerender.experimentalBypassFor[0],
          { type: 'header', key: 'cookie', value: expect.any(String) },
        ],
      });

      const cookie = new RegExp(patched.experimentalBypassFor[1].value);
      expect(
        cookie.test('theme=dark; sb-project-auth-token.0=test-value')
      ).toBe(true);
      expect(cookie.test('supabase-auth-token=test-value')).toBe(true);
      expect(cookie.test('supabase-auth-token.1=test-value')).toBe(true);
      expect(cookie.test('theme=dark')).toBe(false);
      expect(
        cookie.test('sb-project-auth-token-code-verifier=test-value')
      ).toBe(false);
      expect(cookie.test('sb-project-auth-token=; theme=dark')).toBe(false);
      expect(cookie.test('theme=sb-project-auth-token=test-value')).toBe(false);
    } finally {
      rmSync(output, { recursive: true, force: true });
    }
  });

  it('rejects Vercel prerender reuse even when both privacy headers pass', async () => {
    const fetchDocument: typeof fetch = async (_url, options) => {
      const signed = new Headers(options?.headers).has('cookie');
      return new Response(null, {
        headers: {
          'cache-control': signed ? 'private, no-store' : 'public, max-age=0',
          'cf-cache-status': signed ? 'DYNAMIC' : 'HIT',
          'x-vercel-cache': 'HIT',
        },
      });
    };
    await expect(
      verifyImeiVercelPrerenderBypass(fetchDocument)
    ).rejects.toThrow('Vercel HIT');
  });

  it('checks anonymous and signed-in responses on all nine URLs including utility DYNAMIC CF status', async () => {
    const checked: string[] = [];
    const fetchDocument: typeof fetch = async (url, options) => {
      const signed = new Headers(options?.headers).has('cookie');
      const isUtility = utilityUrls.has(String(url));
      if (signed) checked.push(String(url));
      return new Response(null, {
        headers: {
          'cache-control': signed ? 'private, no-store' : 'public, max-age=0',
          ...(signed || !isUtility
            ? {}
            : {
                'cdn-cache-control': 'max-age=270, stale-while-revalidate=30',
              }),
          'cf-cache-status': signed || isUtility ? 'DYNAMIC' : 'HIT',
          'x-vercel-cache': signed ? 'BYPASS' : 'HIT',
        },
      });
    };
    await verifyImeiVercelPrerenderBypass(fetchDocument);
    expect(checked).toEqual(
      documents.map((doc) => `https://ogabassey.com/${doc}`)
    );
  });

  it('rejects utility documents missing anonymous downstream CDN freshness header', async () => {
    const fetchDocument: typeof fetch = async (url, options) => {
      const signed = new Headers(options?.headers).has('cookie');
      const isUtility = utilityUrls.has(String(url));
      return new Response(null, {
        headers: {
          'cache-control': signed ? 'private, no-store' : 'public, max-age=0',
          'cf-cache-status': signed || isUtility ? 'DYNAMIC' : 'HIT',
          'x-vercel-cache': signed ? 'BYPASS' : 'HIT',
        },
      });
    };
    await expect(
      verifyImeiVercelPrerenderBypass(fetchDocument)
    ).rejects.toThrow('/swap: anonymous CDN-Cache-Control null');
  });

  it('rejects utility documents that serve signed-in Vercel HIT even with private cache-control', async () => {
    const fetchDocument: typeof fetch = async (url, options) => {
      const signed = new Headers(options?.headers).has('cookie');
      const isUtility = utilityUrls.has(String(url));
      return new Response(null, {
        headers: {
          'cache-control': signed ? 'private, no-store' : 'public, max-age=0',
          ...(signed || !isUtility
            ? {}
            : {
                'cdn-cache-control': 'max-age=270, stale-while-revalidate=30',
              }),
          'cf-cache-status': signed || isUtility ? 'DYNAMIC' : 'HIT',
          'x-vercel-cache':
            signed && isUtility ? 'HIT' : signed ? 'BYPASS' : 'HIT',
        },
      });
    };
    await expect(
      verifyImeiVercelPrerenderBypass(fetchDocument)
    ).rejects.toThrow(
      '/swap: session cookie returned Cloudflare DYNAMIC, Vercel HIT'
    );
  });

  it('requires exact privacy directive names on signed-in responses', async () => {
    const fetchDocument: typeof fetch = async (_url, options) => {
      const signed = new Headers(options?.headers).has('cookie');
      return new Response(null, {
        headers: {
          'cache-control': signed
            ? 'public, max-age=3600, x-private=1, x-no-store=1'
            : 'public, max-age=0',
          'cf-cache-status': signed ? 'DYNAMIC' : 'HIT',
          'x-vercel-cache': signed ? 'BYPASS' : 'HIT',
        },
      });
    };
    await expect(
      verifyImeiVercelPrerenderBypass(fetchDocument)
    ).rejects.toThrow('x-private=1, x-no-store=1');
  });
});
