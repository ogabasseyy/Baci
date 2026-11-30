// Fails a prebuilt release before upload when any packaged Vercel function
// is over a size ceiling, and prints the five largest.
//
// Why: Vercel refuses a function over 250 MB uncompressed at deploy time,
// after a ~20 minute build and a 400 MB upload (the 60f69e20 release was
// refused at 251.5 MB, PR #4545). Vercel packs several routes into one
// function, so only the packaged output shows the real size.
//
// How a function is measured: the same arithmetic as the Vercel CLI's own
// size check (commands/build: getDirectorySizeInMB + getTotalFileSizeInMB),
// read in the source of vercel 54.17.3 and of 57.0.0, the version
// deploy.yml pins (VERCEL_CLI_VERSION); both compute
// funcDirStats.size + fsRefStats.size with LAMBDA_SIZE_LIMIT_MB = 250.
// Re-check this when that pin changes. That is every file inside the .func directory
// (stat follows symlinks) PLUS every `filePathMap` source in
// .vc-config.json (resolved from the project root), summed with no
// de-duplication. filePathMap keys are relative bundle paths with no
// leading slash (normalizePath in the CLI's filesWithoutFsRefs). Copying
// Vercel's sum means this check can never pass a function Vercel refuses
// or refuse one it accepts on size alone. Aliased functions (a .func
// symlink) are measured once, at their target.
//
// Usage: node .github/scripts/assert-vercel-function-size.mjs [--root .] [--output .vercel/output] [--max-mib 220]
import { existsSync, lstatSync, readdirSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';

export const DEFAULT_MAX_MIB = 220;

/** Size of a regular file (following symlinks), or null when not one. */
function fileSize(path) {
  try {
    const stat = statSync(path);
    return stat.isFile() ? stat.size : null;
  } catch {
    return null;
  }
}

/** Every `*.func` entry (directory or symlink) under `functionsDir`. */
function listFunctionEntries(functionsDir, directory = functionsDir) {
  const entries = [];
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.name.endsWith('.func')) entries.push(path);
    else if (entry.isDirectory()) entries.push(...listFunctionEntries(functionsDir, path));
  }
  return entries;
}

/** Uncompressed bytes Vercel counts for one real `.func` directory. */
export function measureFunction(funcDir, root) {
  let bytes = 0;
  let fileCount = 0;
  const add = (size) => {
    if (size === null) return;
    bytes += size;
    fileCount += 1;
  };
  for (const entry of readdirSync(funcDir, { recursive: true })) add(fileSize(join(funcDir, String(entry))));
  const configPath = join(funcDir, '.vc-config.json');
  const config = existsSync(configPath) ? JSON.parse(readFileSync(configPath, 'utf8')) : {};
  for (const source of Object.values(config.filePathMap ?? {})) {
    if (typeof source === 'string') add(fileSize(join(resolve(root), source)));
  }
  return { bytes, fileCount };
}

/** Measures every distinct function under `<output>/functions`. */
export function analyzeVercelFunctions({ root = '.', output = '.vercel/output', maxMib = DEFAULT_MAX_MIB }) {
  const functionsDir = resolve(root, output, 'functions');
  const byTarget = new Map();
  const dangling = [];
  for (const entry of listFunctionEntries(functionsDir)) {
    let target;
    try {
      target = realpathSync(entry);
    } catch {
      // An alias whose target is missing cannot be measured: fail loudly
      // rather than pass a function nobody looked at.
      dangling.push(relative(functionsDir, entry).split(sep).join('/'));
      continue;
    }
    if (!lstatSync(target).isDirectory()) {
      // A .func that is not a directory cannot be measured either.
      dangling.push(relative(functionsDir, entry).split(sep).join('/'));
      continue;
    }
    const name = relative(functionsDir, entry).split(sep).join('/');
    const known = byTarget.get(target);
    if (known) {
      known.aliases += 1;
      if (!lstatSync(entry).isSymbolicLink()) known.name = name;
      continue;
    }
    byTarget.set(target, { name, aliases: 1, ...measureFunction(target, resolve(root)) });
  }
  const functions = [...byTarget.values()]
    .map((fn) => ({ ...fn, mib: fn.bytes / 1024 / 1024 }))
    .sort((a, b) => b.mib - a.mib);
  return { functions, oversized: functions.filter((fn) => fn.mib > maxMib), dangling, maxMib };
}

/** Report lines and whether the check passed. */
export function formatReport(result) {
  const lines = [];
  const dangling = result.dangling ?? [];
  const ok = result.functions.length > 0 && result.oversized.length === 0 && dangling.length === 0;
  if (result.functions.length === 0) lines.push('::error::No packaged functions found: run this after `vercel build`.');
  for (const name of dangling) {
    lines.push(`::error::${name} could not be measured: it is an alias to a missing target, or not a directory.`);
  }
  lines.push(`Measured ${result.functions.length} packaged functions (uncompressed MiB, routes sharing it):`);
  for (const fn of result.functions.slice(0, 5)) {
    lines.push(`  ${fn.mib.toFixed(2).padStart(8)}  ${fn.name} (${fn.aliases} routes)`);
  }
  for (const fn of result.oversized) {
    lines.push(
      `::error::${fn.name} is ${fn.mib.toFixed(2)} MiB uncompressed, over the ${result.maxMib} MiB ceiling (Vercel refuses 250 MB). Run assert-server-trace-scope.mjs to see which traced files grew.`
    );
  }
  return { ok, lines };
}

function parseArgs(argv) {
  const options = { root: '.', output: '.vercel/output', maxMib: DEFAULT_MAX_MIB };
  for (let i = 0; i < argv.length; i += 2) {
    const value = argv[i + 1];
    if (value === undefined || value.startsWith('--')) throw new Error(`${argv[i]} needs a value`);
    if (argv[i] === '--root') options.root = value;
    else if (argv[i] === '--output') options.output = value;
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
  if (!existsSync(resolve(options.root, options.output, 'functions'))) {
    console.error(`::error::${options.output}/functions does not exist: run this after \`vercel build\`.`);
    process.exit(1);
  }
  const { ok, lines } = formatReport(analyzeVercelFunctions(options));
  for (const line of lines) console.log(line);
  process.exit(ok ? 0 : 1);
}
