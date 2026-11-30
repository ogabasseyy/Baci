import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import type { NextConfig } from 'next';
import { PHASE_PRODUCTION_BUILD } from 'next/constants';
import { collectBuildTraces } from 'next/dist/build/collect-build-traces';
import type { NextConfigComplete } from 'next/dist/server/config-shared';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import rawNextConfig from './next.config';
import {
  getStorefrontMetadataCacheBucket,
  STOREFRONT_METADATA_BLOCKING_BOT_USER_AGENT_REGEX,
} from './src/config/storefront-metadata-cache-bots';

type NextConfigFunction = (
  phase: string,
  context: { defaultConfig: NextConfig }
) => NextConfig | Promise<NextConfig>;

type ResolvableNextConfig = NextConfig | NextConfigFunction;

function resolveNextConfig(config: ResolvableNextConfig): Promise<NextConfig> {
  if (typeof config === 'function') {
    return Promise.resolve(
      config(PHASE_PRODUCTION_BUILD, { defaultConfig: {} })
    );
  }

  return Promise.resolve(config);
}

describe('next.config core options', () => {
  let nextConfig: NextConfig;

  beforeAll(async () => {
    vi.stubEnv('NODE_ENV', 'production');
    nextConfig = await resolveNextConfig(rawNextConfig as ResolvableNextConfig);
  });

  afterAll(() => {
    vi.unstubAllEnvs();
  });

  it('disables the Next.js X-Powered-By header', () => {
    expect(nextConfig.poweredByHeader).toBe(false);
  });

  it('lets proxy handle legacy Klump webhook trailing slash compatibility', () => {
    expect(nextConfig.skipTrailingSlashRedirect).toBe(true);
  });

  it('declares the loopback development origin option exactly once after integration', () => {
    const source = readFileSync(
      resolve(process.cwd(), 'next.config.ts'),
      'utf8'
    );
    expect(source.match(/allowedDevOrigins\s*:/g)).toHaveLength(1);
  });

  it('allows the IPv4 loopback host used by the local storefront browser', () => {
    expect(nextConfig.allowedDevOrigins).toContain('127.0.0.1');
  });

  it('bounds static generation pressure and retries transient page failures', () => {
    expect(nextConfig.experimental).toEqual(
      expect.objectContaining({
        cpus: 1,
        staticGenerationMaxConcurrency: 1,
        staticGenerationMinPagesPerWorker: 1_600,
        staticGenerationRetryCount: 3,
      })
    );
  });

  it('does not pass the removed viewTransition experiment to Next 16.3', () => {
    expect(nextConfig.experimental).not.toHaveProperty('viewTransition');
  });

  it('uses the TypeScript CLI so Next can run the TypeScript 7 compiler', () => {
    expect(nextConfig.experimental?.useTypeScriptCli).toBe(true);
  });

  it('uses the serial native build checker without skipping type errors', () => {
    expect(nextConfig.typescript).toEqual({
      tsconfigPath: 'tsconfig.build.json',
      ignoreBuildErrors: false,
    });
  });

  it('publishes only public PostHog release context envs to the browser bundle', () => {
    expect(nextConfig.env).toEqual(
      expect.not.objectContaining({
        VERCEL_DEPLOYMENT_ID: expect.any(String),
        VERCEL_GIT_COMMIT_REF: expect.any(String),
        VERCEL_GIT_COMMIT_SHA: expect.any(String),
        VERCEL_URL: expect.any(String),
      })
    );
    expect(Object.keys(nextConfig.env ?? {})).toEqual(
      expect.arrayContaining(['NEXT_PUBLIC_VERCEL_ENV'])
    );
  });

  it('keeps server PDF dependencies externalized for Node PDF generation', () => {
    expect(nextConfig.serverExternalPackages).toEqual(
      expect.arrayContaining(['jspdf', 'jspdf-autotable'])
    );
  });

  it('allows tuned OgaBassey image quality values', () => {
    expect(nextConfig.images?.qualities).toEqual([
      35, 50, 60, 70, 75, 80, 85, 90, 100,
    ]);
  });

  it('uses the shared custom next/image loader instead of the default optimizer', () => {
    const loaderFile = nextConfig.images?.loaderFile;

    expect(nextConfig.images?.loader).toBe('custom');
    expect(typeof loaderFile).toBe('string');
    expect(loaderFile).toBe('./src/lib/image-loader.ts');
    expect(existsSync(resolve(process.cwd(), String(loaderFile)))).toBe(true);
  });

  it('uses the same metadata-blocking bot classifier as storefront cache buckets', () => {
    expect(nextConfig.htmlLimitedBots?.source).toBe(
      STOREFRONT_METADATA_BLOCKING_BOT_USER_AGENT_REGEX.source
    );
    expect(nextConfig.htmlLimitedBots?.flags).toContain('i');
    expect(getStorefrontMetadataCacheBucket('Googlebot/2.1')).toBe(
      'metadata-blocking'
    );
    expect(getStorefrontMetadataCacheBucket('Twitterbot/1.0')).toBe(
      'metadata-blocking'
    );
    expect(getStorefrontMetadataCacheBucket('SemrushBot/7~bl')).toBe(
      'metadata-blocking'
    );
    expect(getStorefrontMetadataCacheBucket('GPTBot/1.1')).toBe(
      'metadata-blocking'
    );
    expect(getStorefrontMetadataCacheBucket('ClaudeBot/1.0')).toBe(
      'metadata-blocking'
    );
    expect(getStorefrontMetadataCacheBucket('Claude-User/1.0')).toBe(
      'metadata-blocking'
    );
    expect(getStorefrontMetadataCacheBucket('PerplexityBot/1.0')).toBe(
      'metadata-blocking'
    );
    expect(getStorefrontMetadataCacheBucket('Perplexity-User/1.0')).toBe(
      'metadata-blocking'
    );
    expect(nextConfig.htmlLimitedBots?.test('SemrushBot/7~bl')).toBe(true);
    expect(nextConfig.htmlLimitedBots?.test('GPTBot/1.1')).toBe(true);
    expect(nextConfig.htmlLimitedBots?.test('ClaudeBot/1.0')).toBe(true);
    expect(nextConfig.htmlLimitedBots?.test('Claude-User/1.0')).toBe(true);
    expect(nextConfig.htmlLimitedBots?.test('PerplexityBot/1.0')).toBe(true);
    expect(nextConfig.htmlLimitedBots?.test('Perplexity-User/1.0')).toBe(true);
    expect(
      getStorefrontMetadataCacheBucket(
        'Mozilla/5.0 AppleWebKit/537.36 Chrome/125.0 Safari/537.36'
      )
    ).toBe('streaming');
    expect(
      getStorefrontMetadataCacheBucket('Instagram 350.0.0.29.93 Android')
    ).toBe('streaming');
  });

  it('excludes non-runtime source, public, and tooling files from emitted .nft.json traces while retaining the .mjs cache-handler graph', {
    timeout: 30_000,
  }, async () => {
    const appDir = process.cwd();
    const monorepoRoot = resolve(appDir, '../..');
    const distDir = mkdtempSync(join(tmpdir(), 'baci-next-trace-'));

    try {
      const entryName = 'app/api/probe/route';
      const entryOutputPath = join(distDir, 'server', `${entryName}.js`);
      const pageDir = dirname(entryOutputPath);
      mkdirSync(pageDir, { recursive: true });
      writeFileSync(entryOutputPath, 'module.exports = {};\n');

      const toTraceRel = (appRelativePath: string) =>
        relative(pageDir, join(appDir, appRelativePath)).replace(/\\/g, '/');

      const excludedSentinels = [
        'src/app/page.tsx',
        'src/lib/utils.ts',
        'src/app/globals.css',
        'src/app/theme.scss',
        'src/lib/notes.md',
        'src/data/fixture.json',
        'src/assets/banner.png',
        'src/assets/hero.jpg',
        'src/assets/photo.jpeg',
        'src/assets/anim.gif',
        'src/assets/icon.ico',
        'src/assets/thumb.webp',
        'src/assets/card.avif',
        'src/assets/icon.svg',
        'src/assets/font.woff',
        'src/assets/font.woff2',
        'src/assets/font.ttf',
        'src/assets/clip.mp4',
        'src/lib/cache/remote-cache-handler.test.mjs',
        'public/favicon.ico',
        'orphaned_images_sample/sample.png',
        'tools/script.mjs',
        'mcp-server/index.js',
        'scripts-tmp/temp.mjs',
        'tests/e2e.spec.ts',
        'docs/README.md',
      ];
      const runtimeCacheHandler = 'src/lib/cache/remote-cache-handler.mjs';

      writeFileSync(
        `${entryOutputPath}.nft.json`,
        JSON.stringify({
          version: 1,
          files: [
            ...excludedSentinels.map(toTraceRel),
            toTraceRel(runtimeCacheHandler),
          ],
        })
      );

      await collectBuildTraces({
        dir: appDir,
        distDir,
        outputFileTracingRoot: monorepoRoot,
        edgeRuntimeRoutes: {},
        staticPages: [],
        config: nextConfig as NextConfigComplete,
        buildTraceContext: {
          chunksTrace: {
            action: { input: [] },
            entryNameFilesMap: { [entryName]: [] },
          },
        },
      });

      const routeTrace = JSON.parse(
        readFileSync(`${entryOutputPath}.nft.json`, 'utf8')
      ) as { files: string[] };
      const serverTrace = JSON.parse(
        readFileSync(join(distDir, 'next-server.js.nft.json'), 'utf8')
      ) as { files: string[] };
      const minimalServerTrace = JSON.parse(
        readFileSync(join(distDir, 'next-minimal-server.js.nft.json'), 'utf8')
      ) as { files: string[] };

      for (const sentinel of excludedSentinels) {
        expect(routeTrace.files).not.toContain(toTraceRel(sentinel));
      }
      expect(routeTrace.files).toContain(toTraceRel(runtimeCacheHandler));

      const expectedCacheHandlerGraph = readdirSync(
        join(appDir, 'src/lib/cache')
      )
        .filter(
          (name) =>
            name.endsWith('.mjs') &&
            !name.endsWith('.test.mjs') &&
            name !== 'remote-cache-types.mjs'
        )
        .map((name) => `src/lib/cache/${name}`);

      expect(expectedCacheHandlerGraph.length).toBeGreaterThanOrEqual(12);

      for (const trace of [serverTrace, minimalServerTrace]) {
        for (const handlerFile of expectedCacheHandlerGraph) {
          expect(trace.files.some((entry) => entry.endsWith(handlerFile))).toBe(
            true
          );
        }
        expect(trace.files.some((entry) => entry.endsWith('.test.mjs'))).toBe(
          false
        );
      }
    } finally {
      rmSync(distDir, { recursive: true, force: true });
    }
  });
});
