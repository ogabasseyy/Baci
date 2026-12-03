import { existsSync, readFileSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { buildSync } from 'esbuild';
import { sha256Hex } from './manifest-source-digest';

function readPkgJson(dir: string): Record<string, unknown> | undefined {
  try {
    return JSON.parse(
      readFileSync(path.join(dir, 'package.json'), 'utf8')
    ) as Record<string, unknown>;
  } catch {
    return undefined;
  }
}

interface VerifiedSdkCacheEntry {
  pkgDigest: string;
  inputs: ReadonlyArray<{ fileReal: string; digest: string }>;
  verified: boolean;
}

const ALLOWED_SDK_ENTRY_PATHS = new Set(['./src/index.ts', './dist/index.js']);
const REQUIRED_SDK_EXPORTS = [
  'CommerceProvider',
  'createCommerceClient',
  'matchStorefrontRoute',
  'matchCategorizedStorefrontProductAlias',
];
const MAX_VERIFIED_SDK_CACHE_ENTRIES = 32;
const verifiedSandboxSdkCache = new Map<string, VerifiedSdkCacheEntry>();

function isCacheEntryFresh(
  entry: VerifiedSdkCacheEntry,
  pkgDigest: string,
  sdkDirPrefix: string
): boolean {
  if (entry.pkgDigest !== pkgDigest || entry.inputs.length === 0) return false;
  try {
    return entry.inputs.every(({ fileReal, digest }) => {
      const currentReal = realpathSync(fileReal);
      return (
        currentReal === fileReal &&
        currentReal.startsWith(sdkDirPrefix) &&
        sha256Hex([readFileSync(currentReal, 'utf8')]) === digest
      );
    });
  } catch {
    return false;
  }
}

function hasVerifiedSandboxSdk(rootReal: string): boolean {
  try {
    const sdkPkgReal = realpathSync(
      path.join(rootReal, 'node_modules/@baci/experience-sdk/package.json')
    );
    if (!sdkPkgReal.startsWith(`${rootReal}${path.sep}`)) return false;
    const sdkDir = path.dirname(sdkPkgReal);
    const sdkDirPrefix = `${sdkDir}${path.sep}`;
    const pkgRaw = readFileSync(sdkPkgReal, 'utf8');
    const pkg = JSON.parse(pkgRaw) as {
      name?: unknown;
      type?: unknown;
      exports?: Record<string, unknown>;
    };
    const relEntry = pkg.exports?.['.'];
    if (
      pkg.name !== '@baci/experience-sdk' ||
      pkg.type !== 'module' ||
      typeof relEntry !== 'string' ||
      !ALLOWED_SDK_ENTRY_PATHS.has(relEntry)
    ) {
      return false;
    }
    const entryReal = realpathSync(path.resolve(sdkDir, relEntry));
    if (!entryReal.startsWith(sdkDirPrefix)) return false;

    const pkgDigest = sha256Hex([pkgRaw]);
    const cacheKey = `${rootReal}:${entryReal}`;
    const cached = verifiedSandboxSdkCache.get(cacheKey);
    if (cached && isCacheEntryFresh(cached, pkgDigest, sdkDirPrefix)) {
      return cached.verified;
    }

    const result = buildSync({
      absWorkingDir: sdkDir,
      entryPoints: [entryReal],
      bundle: true,
      write: false,
      format: 'esm',
      platform: 'neutral',
      external: ['react', 'react/*', '@baci/shared', '@baci/shared/*'],
      metafile: true,
      logLevel: 'silent',
    });
    const emittedJs = result.outputFiles?.[0]?.text;
    const inputKeys = Object.keys(result.metafile?.inputs ?? {});
    if (typeof emittedJs !== 'string' || inputKeys.length === 0) return false;
    const inputs: { fileReal: string; digest: string }[] = [];
    for (const relInput of inputKeys) {
      const inputReal = realpathSync(path.resolve(sdkDir, relInput));
      if (!inputReal.startsWith(sdkDirPrefix)) return false;
      inputs.push({
        fileReal: inputReal,
        digest: sha256Hex([readFileSync(inputReal, 'utf8')]),
      });
    }
    // Only on a cache miss, parse the emitted JavaScript without rebundling:
    // the TypeScript bundle metadata can list an export erased from the JS.
    const jsProbe = buildSync({
      stdin: { contents: emittedJs, loader: 'js' },
      bundle: false,
      write: false,
      format: 'esm',
      metafile: true,
      logLevel: 'silent',
    });
    const probeOutput = Object.values(jsProbe.metafile?.outputs ?? {})[0];
    const exportedNames = new Set(probeOutput?.exports ?? []);
    const verified = REQUIRED_SDK_EXPORTS.every((sym) =>
      exportedNames.has(sym)
    );
    if (verifiedSandboxSdkCache.size >= MAX_VERIFIED_SDK_CACHE_ENTRIES) {
      const oldestKey = verifiedSandboxSdkCache.keys().next().value;
      if (oldestKey !== undefined) verifiedSandboxSdkCache.delete(oldestKey);
    }
    verifiedSandboxSdkCache.set(cacheKey, { pkgDigest, inputs, verified });
    return verified;
  } catch {
    return false;
  }
}

function isCompilerPackageDir(dirReal: string): boolean {
  return (
    readPkgJson(dirReal)?.name === '@baci/storefront-compiler' &&
    (existsSync(path.join(dirReal, 'src/compiler/closed-graph-plugin.ts')) ||
      existsSync(path.join(dirReal, 'dist/cli.mjs')))
  );
}

export function resolveCompilerPackageRoot(
  startDir: string,
  allowedSandboxRoots: readonly string[] = ['/opt/experience']
): string {
  let startReal: string;
  try {
    startReal = realpathSync(startDir);
  } catch {
    throw new Error(
      '[GRAPH_ESCAPE_BLOCKED] Unable to locate @baci/storefront-compiler or sandbox rootfs'
    );
  }
  const pinnedSet = new Set(
    allowedSandboxRoots.flatMap((r) => {
      try {
        return [realpathSync(r)];
      } catch {
        return [];
      }
    })
  );
  // Production compiles inside /opt/experience; enforce realpath-pinned sandbox SDK verification first
  // so no nested package.json can bypass SDK export verification inside a pinned sandbox root.
  for (
    let dir = startReal;
    dir !== path.dirname(dir);
    dir = path.dirname(dir)
  ) {
    if (pinnedSet.has(dir)) {
      if (hasVerifiedSandboxSdk(dir)) return dir;
      throw new Error(
        '[GRAPH_ESCAPE_BLOCKED] Unable to locate @baci/storefront-compiler or sandbox rootfs'
      );
    }
  }
  // Workspace fallback for developer tools and tests outside the pinned sandbox.
  // It uses the workspace SDK as installed. The production qualification runner
  // always starts in /opt/experience and requires the SDK export proof above.
  for (
    let dir = startReal;
    dir !== path.dirname(dir);
    dir = path.dirname(dir)
  ) {
    if (isCompilerPackageDir(dir)) return dir;
    if (readPkgJson(dir)?.name === '@baci/monorepo') {
      try {
        const siblingReal = realpathSync(
          path.join(dir, 'apps/storefront-compiler')
        );
        if (
          siblingReal.startsWith(`${dir}${path.sep}`) &&
          isCompilerPackageDir(siblingReal)
        ) {
          return siblingReal;
        }
      } catch {
        // Ignore broken candidate and continue walking.
      }
    }
  }
  throw new Error(
    '[GRAPH_ESCAPE_BLOCKED] Unable to locate @baci/storefront-compiler or sandbox rootfs'
  );
}
