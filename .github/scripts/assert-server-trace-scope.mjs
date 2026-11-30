// Fails a build whose server traces ship app source or other non-runtime
// files, or whose functions approach Vercel's 250 MB uncompressed limit.
//
// Why: a computed path under process.cwd() in code reachable from
// instrumentation.ts made Turbopack trace the whole apps/web directory
// (src, tests, docs, tools, sample images) into every server function,
// and a production deploy was refused at 251.5 MB (PR #4545). Checking
// the build OUTPUT catches every way of reintroducing that, whatever the
// source looks like.
//
// Usage: node .github/scripts/assert-server-trace-scope.mjs [--next-dir apps/web/.next] [--max-mib 150]
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, posix, relative, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';

// The trace-based size below ran about 55 MiB under Vercel's own figure on
// the failed 60f69e20 release (199.8 vs 255.5), because Vercel also packs
// grouped routes, manifests and its config. 150 MiB here therefore means
// roughly 205 MB at Vercel, well under its 250 MB refusal.
export const DEFAULT_MAX_MIB = 150;

// Traces Vercel adds to every function next to the route's own trace.
const INSTRUMENTATION_TRACE = 'server/instrumentation.js.nft.json';
const SHARED_TRACES = [INSTRUMENTATION_TRACE, 'next-minimal-server.js.nft.json'];

// The only apps/web directories a server function may carry (src/ is
// further limited below). Every other app directory fails closed, so a
// new or stray folder (samsung_deploy_stage/, docs/, tests/, ...) cannot
// ride along. Files directly in apps/web (package.json, next.config.ts)
// stay allowed unless they are tests.
const RUNTIME_APP_DIRS = ['public', 'src'];

// The remote cache handler is plain .mjs that Next loads from source at
// runtime (next.config.ts `cacheHandlers`), so it is the only src/ code a
// function may carry.
const ALLOWED_SRC = /^src\/lib\/cache\/[^/]+\.mjs$/;

// Pre-existing references from the lab-only /pilot-lab pages (their
// fixture readers build paths Turbopack cannot scope). They predate the
// whole-project trace, are a few KB, and never run in production (the
// lab gate). instrumentation.ts also imports the lab runtime (behind the
// same gate), so the first real CI build (run 46330837779) showed them in
// the instrumentation trace too. Allowed only in pilot-lab traces and that
// one trace, so nothing else can hide behind them.
const LAB_TRACE_PREFIX = 'server/app/pilot-lab/';
const LAB_IMPORTING_TRACES = ['server/instrumentation.js.nft.json'];
const KNOWN_LAB_REFERENCES = [
  'src/lib/payments/payment-ingress-contract-generations-migration.test.ts',
  'tests/checkout-browser/harness/public/fonts/inter-naira.61440e0f45d4.woff2',
  'tests/checkout-browser/harness/public/phone.svg',
];

function isKnownLabReference(traceName, appPath) {
  return (
    (traceName.startsWith(LAB_TRACE_PREFIX) || LAB_IMPORTING_TRACES.includes(traceName)) &&
    KNOWN_LAB_REFERENCES.some((known) =>
      known.endsWith('/') ? appPath.startsWith(known) : appPath === known
    )
  );
}

const TEST_FILE = /(?:^|\/)[^/]+\.(?:test|spec)\.[cm]?[jt]sx?$/;

// Where the web app sits in the repository. Outside it, a function may
// carry only root-level files such as package.json and the runtime parts
// of workspace packages: packages/<name>/package.json and files under
// packages/<name>/{src,dist,lib}/ that are not tests or test fixtures.
// Everything else (native ios/android code, READMEs, docs, other repo
// folders) fails closed, so a dynamic read reaching it is caught.
const APP_DIR = 'apps/web';
const PACKAGE_RUNTIME_DIRS = ['src', 'dist', 'lib'];
const TEST_FIXTURE_SEGMENT = /(?:^|\/)(?:test-fixtures|__fixtures__|__tests__|__mocks__)\//;

function packageForbiddenReason(repoPath) {
  const [, name, area, rest] = repoPath.split('/');
  if (area === 'package.json' && rest === undefined) return null;
  if (name && rest !== undefined && PACKAGE_RUNTIME_DIRS.includes(area) && !TEST_FIXTURE_SEGMENT.test(repoPath)) {
    return null;
  }
  return `non-runtime package file (packages/${name}/)`;
}

/** Why repository path `repoPath` (outside apps/web) must not ship, or null. */
function repoForbiddenReason(repoPath) {
  if (repoPath.startsWith('..')) return null; // outside the repository (e.g. a global store)
  if (TEST_FILE.test(repoPath)) return 'test file';
  const [top, second] = repoPath.split('/');
  if (second === undefined) return null;
  if (top === 'packages') return packageForbiddenReason(repoPath);
  if (top === 'apps') return `another app (apps/${second}/)`;
  return `repository directory outside the app (${top}/)`;
}

/**
 * Why `appPath` (relative to apps/web, '/'-separated) must not ship in the
 * function traced by `traceName` (relative to .next), or null.
 */
export function forbiddenReason(appPath, traceName = '') {
  if (appPath.startsWith('.next/')) return null;
  if (appPath.split('/').includes('node_modules')) return null;
  if (appPath.startsWith('..')) return repoForbiddenReason(posix.join(APP_DIR, appPath));
  if (isKnownLabReference(traceName, appPath)) return null;
  if (TEST_FILE.test(appPath)) return 'test file';
  if (appPath.startsWith('src/') && !ALLOWED_SRC.test(appPath)) return 'app source (src/)';
  const [top, rest] = appPath.split('/');
  if (rest !== undefined && !RUNTIME_APP_DIRS.includes(top)) return `non-runtime directory (${top}/)`;
  return null;
}

function listTraces(nextDir, directory = nextDir) {
  const traces = [];
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) {
      if (directory === nextDir && entry.name === 'cache') continue;
      traces.push(...listTraces(nextDir, path));
    } else if (entry.name.endsWith('.nft.json')) {
      traces.push(path);
    }
  }
  return traces;
}

function tracedFiles(tracePath) {
  const { files = [] } = JSON.parse(readFileSync(tracePath, 'utf8'));
  return files.map((file) => resolve(dirname(tracePath), file));
}

// A traced file that cannot be read counts as zero bytes and is recorded
// in `missing`, so the report can say the size estimate is low.
function sizeOf(path, sizes, missing) {
  if (!sizes.has(path)) {
    let size = 0;
    try {
      const stat = statSync(path);
      size = stat.isFile() ? stat.size : 0;
    } catch {
      missing.add(path);
    }
    sizes.set(path, size);
  }
  return sizes.get(path);
}

/**
 * Checks every .nft.json under `nextDir`. Returns forbidden references
 * (grouped per trace) and approximate per-function sizes: a route's own
 * trace plus the shared traces every function carries.
 */
export function analyzeServerTraces({ nextDir, maxMib = DEFAULT_MAX_MIB }) {
  const appDir = dirname(resolve(nextDir));
  const traces = listTraces(resolve(nextDir));
  const sizes = new Map();
  const missing = new Set();
  const missingShared = SHARED_TRACES.filter((trace) => !existsSync(join(resolve(nextDir), trace)));
  const shared = SHARED_TRACES.filter((trace) => !missingShared.includes(trace)).flatMap((trace) =>
    tracedFiles(join(resolve(nextDir), trace))
  );
  const violations = [];
  const functions = [];
  for (const trace of traces) {
    const files = tracedFiles(trace);
    const name = relative(resolve(nextDir), trace).split(sep).join('/');
    const bad = new Map();
    for (const file of files) {
      const appPath = relative(appDir, file).split(sep).join('/');
      const reason = forbiddenReason(appPath, name);
      if (reason) bad.set(reason, [...(bad.get(reason) ?? []), appPath]);
    }
    if (bad.size > 0) violations.push({ trace: name, reasons: bad });
    const unique = new Set([...files, ...shared, trace.replace(/\.nft\.json$/, '')]);
    let bytes = 0;
    for (const file of unique) bytes += sizeOf(file, sizes, missing);
    functions.push({ trace: name, mib: bytes / 1024 / 1024 });
  }
  functions.sort((a, b) => b.mib - a.mib);
  const oversized = functions.filter((fn) => fn.mib > maxMib);
  return { traceCount: traces.length, violations, functions, oversized, maxMib, missingFiles: missing.size, missingShared };
}

/** Human-readable report lines and whether the check passed. */
export function formatReport(result) {
  const lines = [];
  const instrumentationMissing = (result.missingShared ?? []).includes(INSTRUMENTATION_TRACE);
  const ok =
    result.traceCount > 0 &&
    result.violations.length === 0 &&
    result.oversized.length === 0 &&
    !instrumentationMissing;
  if (result.traceCount === 0) {
    lines.push('No .nft.json traces found: run this after `next build`.');
  }
  lines.push(`Checked ${result.traceCount} server traces. Largest functions (approximate, MiB):`);
  for (const fn of result.functions.slice(0, 5)) {
    lines.push(`  ${fn.mib.toFixed(1).padStart(7)}  ${fn.trace}`);
  }
  for (const { trace, reasons } of result.violations.slice(0, 10)) {
    for (const [reason, files] of reasons) {
      lines.push(`::error::${trace} traces ${files.length} ${reason} file(s), e.g. ${files.slice(0, 3).join(', ')}`);
    }
  }
  if (result.violations.length > 10) {
    lines.push(`::error::...and ${result.violations.length - 10} more traces with forbidden files.`);
  }
  if (result.violations.length > 0) {
    lines.push(
      '::error::Server functions would ship non-runtime app files. A computed path under process.cwd() (or similar dynamic fs access) usually causes this: look for the "Dynamic filesystem access causes tracing of the whole project" warning in the build log.'
    );
  }
  for (const trace of result.missingShared ?? []) {
    if (trace === INSTRUMENTATION_TRACE) {
      lines.push(
        `::error::${trace} is missing. instrumentation.ts runs in every function and is where a whole-project trace shows up, so the build cannot pass unchecked.`
      );
    } else {
      lines.push(`::warning::Shared trace ${trace} is missing, so every size above is low by its files.`);
    }
  }
  if (result.missingFiles > 0) {
    lines.push(`::warning::${result.missingFiles} traced file(s) could not be read and count as 0 bytes; the sizes above are low by that much. The packaged-size check before upload measures the real output.`);
  }
  for (const fn of result.oversized.slice(0, 5)) {
    lines.push(`::error::${fn.trace} is about ${fn.mib.toFixed(1)} MiB, over the ${result.maxMib} MiB ceiling (Vercel refuses 250 MB).`);
  }
  return { ok, lines };
}

function parseArgs(argv) {
  const options = { nextDir: 'apps/web/.next', maxMib: DEFAULT_MAX_MIB };
  for (let i = 0; i < argv.length; i += 2) {
    const value = argv[i + 1];
    if (value === undefined || value.startsWith('--')) throw new Error(`${argv[i]} needs a value`);
    if (argv[i] === '--next-dir') options.nextDir = value;
    else if (argv[i] === '--max-mib') options.maxMib = Number(value);
    else throw new Error(`Unknown argument: ${argv[i]}`);
  }
  if (!Number.isFinite(options.maxMib) || options.maxMib <= 0) {
    throw new Error('--max-mib must be a positive number');
  }
  return options;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const options = parseArgs(process.argv.slice(2));
  if (!existsSync(options.nextDir)) {
    console.error(`::error::${options.nextDir} does not exist: run this after \`next build\`.`);
    process.exit(1);
  }
  const { ok, lines } = formatReport(analyzeServerTraces(options));
  for (const line of lines) console.log(line);
  process.exit(ok ? 0 : 1);
}
