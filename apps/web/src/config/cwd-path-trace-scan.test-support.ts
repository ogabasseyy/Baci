import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';

// Test helpers for the whole-project trace guard. A cwd path with a
// computed segment (e.g. joining a variable file name to process.cwd())
// makes Turbopack trace the entire app directory into every function
// that reaches it, so the instrumentation import graph must keep every
// cwd path segment a plain string literal.

const QUOTES = new Set(["'", '"', '`']);

// Removes comments, keeping strings intact (a URL inside a string is
// not a comment). Template literals are kept verbatim.
export function stripComments(source: string): string {
  let out = '';
  let i = 0;
  while (i < source.length) {
    const ch = source[i];
    if (QUOTES.has(ch)) {
      const end = skipString(source, i);
      out += source.slice(i, end);
      i = end;
    } else if (ch === '/' && source[i + 1] === '/') {
      while (i < source.length && source[i] !== '\n') i++;
    } else if (ch === '/' && source[i + 1] === '*') {
      const end = source.indexOf('*/', i + 2);
      i = end === -1 ? source.length : end + 2;
    } else {
      out += ch;
      i++;
    }
  }
  return out;
}

function skipString(source: string, start: number): number {
  const quote = source[start];
  let i = start + 1;
  while (i < source.length && source[i] !== quote) {
    i += source[i] === '\\' ? 2 : 1;
  }
  return i + 1;
}

// Splits the argument list that starts right after `(` at `open`, with
// balanced (), [], {} and strings, so calls inside an argument such as
// `configName()` or `files.at(0)` stay part of that argument.
function readArguments(source: string, open: number) {
  const args: string[] = [];
  let depth = 0;
  let current = '';
  let i = open;
  while (i < source.length) {
    const ch = source[i];
    if (QUOTES.has(ch)) {
      const end = skipString(source, i);
      current += source.slice(i, end);
      i = end;
      continue;
    }
    if (ch === '(' || ch === '[' || ch === '{') depth++;
    if (ch === ')' || ch === ']' || ch === '}') {
      if (depth === 0) break;
      depth--;
    }
    if (ch === ',' && depth === 0) {
      args.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
    i++;
  }
  if (current.trim()) args.push(current.trim());
  return { args, end: i };
}

const STRING_LITERAL = /^(?:'(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*"|`[^`$]*`)$/;
const PATH_CALL = /(?<![\w$])(?:join|resolve)\s*\(/g;

// Names bound to the cwd in this file, plus the cwd call itself.
function cwdExpressions(source: string): Set<string> {
  const names = new Set(['process.cwd()', 'cwd']);
  for (const match of source.matchAll(
    /\b(?:const|let|var)\s+([\w$]+)\s*=\s*process\.cwd\(\s*\)/g
  )) {
    names.add(match[1]);
  }
  return names;
}

/** Returns each cwd-rooted join/resolve call with a non-literal segment. */
export function computedCwdPaths(rawSource: string): string[] {
  const source = stripComments(rawSource);
  const cwdNames = cwdExpressions(source);
  const found: string[] = [];
  for (const match of source.matchAll(PATH_CALL)) {
    const open = (match.index ?? 0) + match[0].length;
    const { args, end } = readArguments(source, open);
    const [first, ...segments] = args;
    if (!first || !cwdNames.has(first.replace(/\s+/g, ''))) continue;
    if (!segments.every((segment) => STRING_LITERAL.test(segment))) {
      found.push(`${match[0].replace(/\s+/g, '')}${source.slice(open, end)})`);
    }
  }
  return found;
}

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

function resolveModule(srcDir: string, fromFile: string, specifier: string) {
  let base: string;
  if (specifier.startsWith('@/')) base = join(srcDir, specifier.slice(2));
  else if (specifier.startsWith('.'))
    base = resolve(dirname(fromFile), specifier);
  else return undefined; // packages: not app source
  const candidates = [
    ...EXTENSIONS.map((ext) => base + ext),
    ...EXTENSIONS.slice(1).map((ext) => join(base, `index${ext}`)),
  ];
  return candidates.find((file) => existsSync(file) && statSync(file).isFile());
}

/** Every app source file reachable at runtime from `entry` (src-relative). */
export function runtimeImportGraph(srcDir: string, entry: string): string[] {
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
      const target = resolveModule(srcDir, file, specifier);
      if (target && !seen.has(target)) queue.push(target);
    }
  }
  return [...seen].map((file) => relative(srcDir, file)).sort();
}
