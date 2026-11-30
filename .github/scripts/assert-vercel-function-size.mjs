// Fails a prebuilt release before upload when any packaged Vercel function
// is over a size ceiling, and prints the five largest.
//
// Why: Vercel refuses a function over 250 MB uncompressed at deploy time,
// after a ~20 minute build and a 400 MB upload (the 60f69e20 release was
// refused at 251.5 MB, PR #4545). Vercel packs several routes into one
// function, so only the packaged output shows the real size.
//
// How a function is measured, matching Vercel's own figures on that
// release (e.g. /forgot-password 255.45, /llms.txt 218.02, /_middleware
// 179.24): every regular file inside the .func directory plus every
// source in .vc-config.json `filePathMap` (resolved from the project
// root), each destination counted once, symlinks counted as zero.
// Aliased functions (a .func symlink) are measured once, at their target.
//
// Usage: node .github/scripts/assert-vercel-function-size.mjs [--root .] [--output .vercel/output] [--max-mib 220]
import { existsSync, lstatSync, readdirSync, readFileSync, realpathSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';

export const DEFAULT_MAX_MIB = 220;

function fileSize(path) {
  try {
    const stat = lstatSync(path);
    return stat.isFile() ? stat.size : 0;
  } catch {
    return 0;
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

function physicalFiles(directory, base = directory, files = new Map()) {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) physicalFiles(path, base, files);
    else files.set(relative(base, path).split(sep).join('/'), fileSize(path));
  }
  return files;
}

/** Uncompressed bytes Vercel counts for one real `.func` directory. */
export function measureFunction(funcDir, root) {
  const files = physicalFiles(funcDir);
  const configPath = join(funcDir, '.vc-config.json');
  const config = existsSync(configPath) ? JSON.parse(readFileSync(configPath, 'utf8')) : {};
  for (const [destination, source] of Object.entries(config.filePathMap ?? {})) {
    if (!files.has(destination)) files.set(destination, fileSize(resolve(root, source)));
  }
  let bytes = 0;
  for (const size of files.values()) bytes += size;
  return { bytes, fileCount: files.size };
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
