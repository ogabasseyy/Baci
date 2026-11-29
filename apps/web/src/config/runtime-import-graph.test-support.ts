import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { stripComments } from './cwd-path-trace-scan.test-support';

// Test helper: the app and workspace source files reachable at runtime
// from an entry module, for the whole-project trace guard. Best effort:
// it follows static, dynamic and re-export specifiers, the `@/` alias
// and workspace packages, and skips third-party packages.

const IMPORT_SPECIFIER =
  /(?:\bimport\s*\(\s*|\bfrom\s*|\bimport\s+)(['"])([^'"]+)\1/g;
const TYPE_ONLY = /^\s*(?:import|export)\s+type\b/;
const EXTENSIONS = ['', '.ts', '.tsx', '.mts', '.mjs', '.js'];

/** Runtime import specifiers (type-only imports never reach the bundle). */
export function runtimeImportSpecifiers(rawSource: string): string[] {
  const statements = stripComments(rawSource).split(
    /;|\n(?=\s*(?:import|export)\b)/
  );
  return statements
    .filter((statement) => !TYPE_ONLY.test(statement))
    .flatMap((statement) =>
      [...statement.matchAll(IMPORT_SPECIFIER)].map((match) => match[2])
    );
}

interface WorkspacePackage {
  dir: string;
  exports: Record<string, unknown>;
}

/** Workspace packages under <repo>/packages, keyed by package name. */
export function workspacePackages(
  repoRoot: string
): Map<string, WorkspacePackage> {
  const packages = new Map<string, WorkspacePackage>();
  const packagesDir = join(repoRoot, 'packages');
  for (const name of readdirSync(packagesDir)) {
    const manifest = join(packagesDir, name, 'package.json');
    if (!existsSync(manifest)) continue;
    const parsed = JSON.parse(readFileSync(manifest, 'utf8')) as {
      name?: string;
      exports?: Record<string, unknown>;
    };
    if (parsed.name) {
      packages.set(parsed.name, {
        dir: join(packagesDir, name),
        exports: parsed.exports ?? {},
      });
    }
  }
  return packages;
}

function workspaceBase(
  packages: Map<string, WorkspacePackage>,
  specifier: string
): string | undefined {
  const [scope, name, ...rest] = specifier.split('/');
  const pkg = packages.get(`${scope}/${name}`);
  if (!pkg) return undefined;
  const subpath = rest.length ? `./${rest.join('/')}` : '.';
  const target = pkg.exports[subpath];
  // Plain-string exports point at source; otherwise mirror the tsconfig
  // `@baci/shared/*` -> `src/*` path mapping.
  if (typeof target === 'string') return join(pkg.dir, target);
  return join(pkg.dir, 'src', rest.length ? rest.join('/') : 'index');
}

function resolveModule(
  srcDir: string,
  packages: Map<string, WorkspacePackage>,
  fromFile: string,
  specifier: string
) {
  let base: string | undefined;
  if (specifier.startsWith('@/')) base = join(srcDir, specifier.slice(2));
  else if (specifier.startsWith('.'))
    base = resolve(dirname(fromFile), specifier);
  else if (specifier.startsWith('@')) base = workspaceBase(packages, specifier);
  if (!base) return undefined; // third-party packages: not our source
  const candidates = [
    ...EXTENSIONS.map((ext) => base + ext),
    ...EXTENSIONS.slice(1).map((ext) => join(base, `index${ext}`)),
  ];
  return candidates.find((file) => existsSync(file) && statSync(file).isFile());
}

/** Every source file reachable at runtime from `entry` (src-relative). */
export function runtimeImportGraph(
  srcDir: string,
  entry: string,
  repoRoot = resolve(srcDir, '../../..')
): string[] {
  const packages = workspacePackages(repoRoot);
  const seen = new Set<string>();
  const queue = [join(srcDir, entry)];
  while (queue.length > 0) {
    const file = queue.pop() as string;
    if (seen.has(file)) continue;
    seen.add(file);
    if (!/\.(?:ts|tsx|mts|mjs|js)$/.test(file)) continue;
    for (const specifier of runtimeImportSpecifiers(
      readFileSync(file, 'utf8')
    )) {
      const target = resolveModule(srcDir, packages, file, specifier);
      if (target && !seen.has(target)) queue.push(target);
    }
  }
  return [...seen].map((file) => relative(srcDir, file)).sort();
}
