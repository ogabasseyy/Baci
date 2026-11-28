import { StorefrontCompilerError } from './closed-graph-plugin';

const REGEX_PREFIX_KEYWORDS = new Set(
  'await|case|delete|do|else|in|instanceof|new|of|return|throw|typeof|void|yield'.split(
    '|'
  )
);

const CONDITION_PAREN_KEYWORDS = new Set(['if', 'while', 'for', 'with']);

function isIdentStart(ch: number): boolean {
  return (
    (ch >= 65 && ch <= 90) ||
    (ch >= 97 && ch <= 122) ||
    ch === 95 ||
    ch === 36 ||
    ch > 127
  );
}

function isIdentPart(ch: number): boolean {
  return isIdentStart(ch) || (ch >= 48 && ch <= 57);
}

function skipWhitespaceAndComments(src: string, start: number): number {
  let i = start;
  const len = src.length;
  while (i < len) {
    const ch = src.charCodeAt(i);
    if (ch === 32 || ch === 9 || ch === 10 || ch === 13) {
      i += 1;
    } else if (ch === 47 && src.charCodeAt(i + 1) === 47) {
      i += 2;
      while (i < len && src.charCodeAt(i) !== 10) i += 1;
    } else if (ch === 47 && src.charCodeAt(i + 1) === 42) {
      i += 2;
      while (
        i < len &&
        !(src.charCodeAt(i) === 42 && src.charCodeAt(i + 1) === 47)
      ) {
        i += 1;
      }
      i += 2;
    } else {
      break;
    }
  }
  return i;
}

function skipQuotedString(src: string, quotePos: number): number {
  const quote = src.charCodeAt(quotePos);
  let i = quotePos + 1;
  while (i < src.length) {
    const c = src.charCodeAt(i);
    if (c === 92) i += 2;
    else if (c === quote) return i + 1;
    else i += 1;
  }
  return i;
}

function skipRegexLiteral(src: string, slashPos: number): number {
  let i = slashPos + 1;
  let inCharClass = false;
  while (i < src.length) {
    const c = src.charCodeAt(i);
    if (c === 92) i += 2;
    else if (c === 91) {
      inCharClass = true;
      i += 1;
    } else if (c === 93) {
      inCharClass = false;
      i += 1;
    } else if (c === 47 && !inCharClass) {
      i += 1;
      while (i < src.length && isIdentPart(src.charCodeAt(i))) i += 1;
      return i;
    } else {
      i += 1;
    }
  }
  return i;
}

function isMethodDefinitionSignature(
  src: string,
  openParenIdx: number
): boolean {
  let depth = 1;
  let i = openParenIdx + 1;
  const len = src.length;
  while (i < len && depth > 0) {
    i = skipWhitespaceAndComments(src, i);
    if (i >= len) return false;
    const c = src.charCodeAt(i);
    if (c === 34 || c === 39 || c === 96) {
      i = skipQuotedString(src, i);
    } else if (c === 40) {
      depth += 1;
      i += 1;
    } else if (c === 41) {
      depth -= 1;
      i += 1;
    } else {
      i += 1;
    }
  }
  if (depth !== 0) return false;
  const afterClose = skipWhitespaceAndComments(src, i);
  return src.charCodeAt(afterClose) === 123;
}

export function assertNoUnresolvedDynamicImports(
  code: string,
  allowedDynamicSpecifiers: ReadonlySet<string>
): void {
  const len = code.length;
  const parenCondStack: boolean[] = [];
  const templateBraceDepths: number[] = [];
  let braceDepth = 0;
  let canStartRegex = true;
  let prevWasDot = false;
  let lastWord = '';
  let i = 0;

  const consumeTemplateChunk = (startIdx: number): number => {
    let p = startIdx;
    while (p < len) {
      const c = code.charCodeAt(p);
      if (c === 92) p += 2;
      else if (c === 96) {
        canStartRegex = false;
        return p + 1;
      } else if (c === 36 && code.charCodeAt(p + 1) === 123) {
        templateBraceDepths.push(braceDepth);
        braceDepth += 1;
        canStartRegex = true;
        return p + 2;
      } else {
        p += 1;
      }
    }
    return p;
  };

  while (i < len) {
    i = skipWhitespaceAndComments(code, i);
    if (i >= len) break;
    const ch = code.charCodeAt(i);

    if (ch === 34 || ch === 39) {
      i = skipQuotedString(code, i);
      canStartRegex = false;
      prevWasDot = false;
      lastWord = '';
      continue;
    }
    if (ch === 96) {
      i = consumeTemplateChunk(i + 1);
      prevWasDot = false;
      lastWord = '';
      continue;
    }
    if (ch === 47 && canStartRegex) {
      i = skipRegexLiteral(code, i);
      canStartRegex = false;
      prevWasDot = false;
      lastWord = '';
      continue;
    }
    if (isIdentStart(ch)) {
      const start = i;
      i += 1;
      while (i < len && isIdentPart(code.charCodeAt(i))) i += 1;
      const word = code.slice(start, i);
      if (word === 'import' && !prevWasDot) {
        const afterImport = skipWhitespaceAndComments(code, i);
        if (
          code.charCodeAt(afterImport) === 40 &&
          !isMethodDefinitionSignature(code, afterImport)
        ) {
          const argStart = skipWhitespaceAndComments(code, afterImport + 1);
          const quoteChar = code.charCodeAt(argStart);
          if (quoteChar !== 34 && quoteChar !== 39) {
            throw new StorefrontCompilerError(
              'GRAPH_ESCAPE_BLOCKED',
              'Unresolved non-literal dynamic import() expression is forbidden in storefront code'
            );
          }
          const strEnd = skipQuotedString(code, argStart);
          const afterStr = skipWhitespaceAndComments(code, strEnd);
          if (code.charCodeAt(afterStr) !== 41) {
            throw new StorefrontCompilerError(
              'GRAPH_ESCAPE_BLOCKED',
              'Dynamic import() with extra arguments or unresolved expression is forbidden'
            );
          }
          const rawLit = code.slice(argStart, strEnd);
          let spec = '';
          try {
            if (quoteChar === 34) {
              const parsedLit: unknown = JSON.parse(rawLit);
              spec = typeof parsedLit === 'string' ? parsedLit : '';
            } else {
              spec = rawLit.slice(1, -1);
            }
          } catch {
            spec = '';
          }
          if (!allowedDynamicSpecifiers.has(spec)) {
            throw new StorefrontCompilerError(
              'GRAPH_ESCAPE_BLOCKED',
              `Unresolved dynamic import specifier "${spec}" escaped the closed virtual graph`
            );
          }
          i = afterStr + 1;
          canStartRegex = false;
          prevWasDot = false;
          lastWord = '';
          continue;
        }
      }
      canStartRegex = !prevWasDot && REGEX_PREFIX_KEYWORDS.has(word);
      prevWasDot = false;
      lastWord = word;
      continue;
    }
    if (ch >= 48 && ch <= 57) {
      while (
        i < len &&
        (isIdentPart(code.charCodeAt(i)) || code.charCodeAt(i) === 46)
      ) {
        i += 1;
      }
      canStartRegex = false;
      prevWasDot = false;
      lastWord = '';
      continue;
    }
    if (ch === 40) {
      parenCondStack.push(CONDITION_PAREN_KEYWORDS.has(lastWord));
      canStartRegex = true;
      prevWasDot = false;
      lastWord = '';
      i += 1;
      continue;
    }
    if (ch === 41) {
      canStartRegex = parenCondStack.pop() === true;
      prevWasDot = false;
      lastWord = '';
      i += 1;
      continue;
    }
    if (ch === 123) {
      braceDepth += 1;
      canStartRegex = true;
      prevWasDot = false;
      lastWord = '';
      i += 1;
      continue;
    }
    if (ch === 125) {
      braceDepth -= 1;
      if (
        templateBraceDepths.length > 0 &&
        templateBraceDepths[templateBraceDepths.length - 1] === braceDepth
      ) {
        templateBraceDepths.pop();
        i = consumeTemplateChunk(i + 1);
      } else {
        canStartRegex = true;
        i += 1;
      }
      prevWasDot = false;
      lastWord = '';
      continue;
    }
    if (
      (ch === 43 && code.charCodeAt(i + 1) === 43) ||
      (ch === 45 && code.charCodeAt(i + 1) === 45)
    ) {
      canStartRegex = false;
      prevWasDot = false;
      lastWord = '';
      i += 2;
      continue;
    }
    const isSpread =
      ch === 46 &&
      code.charCodeAt(i + 1) === 46 &&
      code.charCodeAt(i + 2) === 46;
    prevWasDot = ch === 46 && !isSpread;
    canStartRegex = ch !== 93 && !prevWasDot;
    lastWord = '';
    i += isSpread ? 3 : 1;
  }
}
