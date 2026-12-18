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
const hasSessionHeader = (headers?: HeadersInit) => {
  const h = new Headers(headers);
  return (
    h.has('cookie') || h.has('authorization') || h.has('x-supabase-auth-token')
  );
};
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

const expectAllFilesUnchanged = (files: string[], expected: string) => {
  for (const path of files) expect(readFileSync(path, 'utf8')).toBe(expected);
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
      expectAllFilesUnchanged(artifacts.slice(0, -1), original);
      const invalidFallbacks = [
        null,
        '',
        '  ',
        { type: 'FileFsRef' },
        { type: 'FileFsRef', fsPath: '' },
        { type: 'FileFsRef', fsPath: '  ' },
      ];
      for (const invalidFallback of invalidFallbacks) {
        writeFileSync(
          lastArtifact,
          JSON.stringify({ ...config, fallback: invalidFallback })
        );
        expect(() => configureImeiVercelPrerenderBypass(output)).toThrow(
          'Unexpected Next.js prerender config shape'
        );
        expectAllFilesUnchanged(artifacts.slice(0, -1), original);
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
          { type: 'header', key: 'authorization' },
          { type: 'header', key: 'x-supabase-auth-token' },
        ],
      });

      const cookie = new RegExp(patched.experimentalBypassFor[1].value);
      for (const [header, expected] of [
        ['theme=dark; sb-project-auth-token.0=test-value', true],
        ['supabase-auth-token=test-value', true],
        ['supabase-auth-token.1=test-value', true],
        ['theme=dark', false],
        ['sb-project-auth-token-code-verifier=test-value', false],
        ['sb-project-auth-token=; theme=dark', false],
        ['theme=sb-project-auth-token=test-value', false],
      ] as const) {
        expect(cookie.test(header)).toBe(expected);
      }
    } finally {
      rmSync(output, { recursive: true, force: true });
    }
  });

  const mockDoc = (
    overrideFor: (
      url: string,
      opts?: RequestInit
    ) => Record<string, string> | undefined
  ) =>
    verifyImeiVercelPrerenderBypass(async (url, opts) => {
      const signed = hasSessionHeader(opts?.headers);
      const isUtility = utilityUrls.has(String(url));
      const base: Record<string, string> = {
        'cache-control': signed
          ? 'private, no-store'
          : 'public, max-age=0, must-revalidate',
        'cf-cache-status': signed || isUtility ? 'DYNAMIC' : 'HIT',
        'x-vercel-cache': signed ? 'BYPASS' : 'HIT',
      };
      if (!signed && isUtility) {
        base['cdn-cache-control'] = 'max-age=270, stale-while-revalidate=30';
      }
      const override = overrideFor(String(url), opts);
      return new Response(null, {
        headers: override ? { ...base, ...override } : base,
      });
    });

  it('rejects Vercel prerender reuse even when both privacy headers pass', async () => {
    await expect(mockDoc(() => ({ 'x-vercel-cache': 'HIT' }))).rejects.toThrow(
      'Vercel HIT'
    );
  });

  it('checks anonymous and session probes across nine URLs including mixed-case IMEI headers', async () => {
    const checked: [string, string][] = [];
    await mockDoc((url, opts) => {
      for (const key of Object.keys(opts?.headers ?? {})) {
        if (hasSessionHeader({ [key]: 'probe' })) checked.push([url, key]);
      }
      return undefined;
    });
    expect(checked).toEqual(
      documents.flatMap((doc) => [
        [`https://ogabassey.com/${doc}`, 'cookie'],
        [`https://ogabassey.com/${doc}`, 'authorization'],
        [`https://ogabassey.com/${doc}`, 'x-supabase-auth-token'],
        ...(doc.startsWith('imei-check')
          ? [
              [`https://ogabassey.com/${doc}`, 'Authorization'],
              [`https://ogabassey.com/${doc}`, 'X-Supabase-Auth-Token'],
            ]
          : []),
      ])
    );
  });

  it('rejects utility documents with private anonymous cache-control or missing CDN header', async () => {
    await expect(
      verifyImeiVercelPrerenderBypass(async (url, opts) => {
        const isUtility = utilityUrls.has(String(url));
        const signed = hasSessionHeader(opts?.headers);
        return new Response(null, {
          headers: {
            'cache-control': signed
              ? 'private, no-store'
              : 'public, max-age=0, must-revalidate',
            'cf-cache-status': signed || isUtility ? 'DYNAMIC' : 'HIT',
            'x-vercel-cache': signed ? 'BYPASS' : 'HIT',
          },
        });
      })
    ).rejects.toThrow('/swap: anonymous CDN-Cache-Control null');

    await expect(
      mockDoc((url, opts) =>
        !hasSessionHeader(opts?.headers) && utilityUrls.has(url)
          ? { 'cache-control': 'private, no-store, max-age=0, must-revalidate' }
          : undefined
      )
    ).rejects.toThrow('/swap: anonymous Cache-Control');
  });

  it('rejects a warm utility response leaking the ISR lifetime after a correct cold response', async () => {
    let reads = 0;
    const signedPaths = new Set<string>();
    await expect(
      mockDoc((url, opts) => {
        if (utilityUrls.has(url) && hasSessionHeader(opts?.headers)) {
          signedPaths.add(url);
        }
        return url.endsWith('/swap') &&
          !hasSessionHeader(opts?.headers) &&
          ++reads === 2
          ? { 'cache-control': 's-maxage=300, stale-while-revalidate=3300' }
          : undefined;
      })
    ).rejects.toThrow('/swap: anonymous Cache-Control');
    expect(signedPaths).toEqual(utilityUrls);
  });

  it('rejects header-authenticated Vercel HIT on utility documents even with private headers', async () => {
    await expect(
      mockDoc((url, opts) =>
        utilityUrls.has(url) && new Headers(opts?.headers).has('authorization')
          ? { 'x-vercel-cache': 'HIT' }
          : undefined
      )
    ).rejects.toThrow(
      '/swap: authorization header returned Cloudflare DYNAMIC, Vercel HIT'
    );
  });

  it('checks privacy headers before retrying cold-prerender session responses', async () => {
    const counts = new Map<string, number>();
    const bump = (url: string) => {
      const next = (counts.get(url) ?? 0) + 1;
      counts.set(url, next);
      return next;
    };
    await mockDoc((url, opts) =>
      hasSessionHeader(opts?.headers) &&
      url.endsWith('/swap') &&
      bump(url) === 1
        ? { 'x-vercel-cache': 'PRERENDER' }
        : undefined
    );
    expect(counts.get('https://ogabassey.com/swap')).toBe(4);
    counts.clear();
    await expect(
      mockDoc((url, opts) =>
        hasSessionHeader(opts?.headers) &&
        url.endsWith('/swap') &&
        bump(url) === 1
          ? {
              'cache-control': 'public, max-age=0, must-revalidate',
              'x-vercel-cache': 'MISS',
            }
          : undefined
      )
    ).rejects.toThrow(
      '/swap: session cookie returned Cloudflare DYNAMIC, Vercel MISS'
    );
  });

  it('requires exact privacy directive names on signed-in responses', async () => {
    await expect(
      mockDoc((_url, opts) =>
        hasSessionHeader(opts?.headers)
          ? {
              'cache-control':
                'public, max-age=3600, x-private=1, x-no-store=1',
            }
          : undefined
      )
    ).rejects.toThrow('x-private=1, x-no-store=1');
  });
});
