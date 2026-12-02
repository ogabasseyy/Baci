import { existsSync, readFileSync, realpathSync } from 'node:fs';
import path from 'node:path';

function readPkgJson(dir: string): Record<string, unknown> | undefined {
  try {
    return JSON.parse(
      readFileSync(path.join(dir, 'package.json'), 'utf8')
    ) as Record<string, unknown>;
  } catch {
    return undefined;
  }
}

function hasVerifiedSandboxSdk(rootReal: string): boolean {
  try {
    const sdkPkgReal = realpathSync(
      path.join(rootReal, 'node_modules/@baci/experience-sdk/package.json')
    );
    if (!sdkPkgReal.startsWith(`${rootReal}${path.sep}`)) return false;
    const sdkDir = path.dirname(sdkPkgReal);
    const pkg = JSON.parse(readFileSync(sdkPkgReal, 'utf8')) as {
      name?: unknown;
      exports?: Record<string, unknown>;
    };
    const relEntry = pkg.exports?.['.'];
    if (pkg.name !== '@baci/experience-sdk' || typeof relEntry !== 'string') {
      return false;
    }
    const entryReal = realpathSync(path.resolve(sdkDir, relEntry));
    return (
      entryReal.startsWith(`${sdkDir}${path.sep}`) &&
      readFileSync(entryReal, 'utf8').includes('createCommerceClient')
    );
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
