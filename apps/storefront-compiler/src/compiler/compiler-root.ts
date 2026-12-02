import { existsSync, readFileSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { buildSync } from 'esbuild';

function readPkgJson(dir: string): Record<string, unknown> | undefined {
  try {
    return JSON.parse(
      readFileSync(path.join(dir, 'package.json'), 'utf8')
    ) as Record<string, unknown>;
  } catch {
    return undefined;
  }
}

const ALLOWED_SDK_ENTRY_PATHS = new Set(['./src/index.ts', './dist/index.js']);
const REQUIRED_SDK_EXPORTS = ['CommerceProvider', 'createCommerceClient'];

function hasVerifiedSandboxSdk(rootReal: string): boolean {
  try {
    const sdkPkgReal = realpathSync(
      path.join(rootReal, 'node_modules/@baci/experience-sdk/package.json')
    );
    if (!sdkPkgReal.startsWith(`${rootReal}${path.sep}`)) return false;
    const sdkDir = path.dirname(sdkPkgReal);
    const pkg = JSON.parse(readFileSync(sdkPkgReal, 'utf8')) as {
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
    if (!entryReal.startsWith(`${sdkDir}${path.sep}`)) return false;
    const result = buildSync({
      entryPoints: [entryReal],
      bundle: true,
      write: false,
      format: 'esm',
      platform: 'neutral',
      external: ['react', 'react/*', '@baci/shared', '@baci/shared/*'],
      metafile: true,
      logLevel: 'silent',
    });
    const entryOutput = Object.values(result.metafile?.outputs ?? {}).find(
      (out) => {
        if (typeof out.entryPoint !== 'string') return false;
        try {
          return realpathSync(path.resolve(out.entryPoint)) === entryReal;
        } catch {
          return false;
        }
      }
    );
    const exportedNames = new Set(entryOutput?.exports ?? []);
    return REQUIRED_SDK_EXPORTS.every((sym) => exportedNames.has(sym));
  } catch {
    return false;
  }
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
  for (
    let dir = startReal;
    dir !== path.dirname(dir);
    dir = path.dirname(dir)
  ) {
    if (
      readPkgJson(dir)?.name === '@baci/storefront-compiler' &&
      (existsSync(path.join(dir, 'src/compiler/closed-graph-plugin.ts')) ||
        existsSync(path.join(dir, 'dist/cli.mjs')))
    ) {
      return dir;
    }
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
  for (
    let dir = startReal;
    dir !== path.dirname(dir);
    dir = path.dirname(dir)
  ) {
    if (pinnedSet.has(dir) && hasVerifiedSandboxSdk(dir)) return dir;
  }
  throw new Error(
    '[GRAPH_ESCAPE_BLOCKED] Unable to locate @baci/storefront-compiler or sandbox rootfs'
  );
}
