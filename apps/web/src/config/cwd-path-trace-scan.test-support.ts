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
const CALL = /(?<![\w$.])((?:[\w$]+\s*\.\s*)?[\w$]+)\s*\(/g;
const PATH_HELPERS = new Set(['join', 'resolve']);
// Group 2: group 1 of the named-import pattern below holds the bindings.
const PATH_MODULE = `(['"])(?:node:)?path\\2`;

// Callee spellings that mean path.join/path.resolve in this file: the
// bare names, any `x.join`/`x.resolve` member call, and local aliases
// from named imports (`import { join as pathJoin } from 'node:path'`).
// Namespace and default imports (`* as p`, `import p from 'path'`) are
// covered by the member-call rule.
function pathCallees(source: string): Set<string> {
  const callees = new Set(PATH_HELPERS);
  const named = new RegExp(
    `\\bimport\\s*(?:[\\w$]+\\s*,\\s*)?\\{([^}]*)\\}\\s*from\\s*${PATH_MODULE}`,
    'g'
  );
  for (const match of source.matchAll(named)) {
    for (const part of match[1].split(',')) {
      const [imported, local] = part.trim().split(/\s+as\s+/);
      if (PATH_HELPERS.has(imported) && local) callees.add(local.trim());
    }
  }
  return callees;
}

function isPathCall(callee: string, callees: Set<string>): boolean {
  const member = callee.split('.').map((part) => part.trim());
  return member.length === 2
    ? PATH_HELPERS.has(member[1])
    : callees.has(callee);
}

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

/** Returns each cwd-rooted path join/resolve call with a non-literal segment. */
export function computedCwdPaths(rawSource: string): string[] {
  const source = stripComments(rawSource);
  const cwdNames = cwdExpressions(source);
  const callees = pathCallees(source);
  const found: string[] = [];
  for (const match of source.matchAll(CALL)) {
    if (!isPathCall(match[1], callees)) continue;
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
