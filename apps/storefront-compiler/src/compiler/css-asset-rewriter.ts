import { decodeCssEscapes } from './css-escape-decoder';

const IMAGE_SET_TOKEN_RE =
  /\b(?:url|type)\s*\(\s*(?:"(?:[^"\\]|\\[\s\S])*"|'(?:[^'\\]|\\[\s\S])*'|[^'")\s]*)\s*\)|"((?:[^"\\]|\\[\s\S])*)"|'((?:[^'\\]|\\[\s\S])*)'/gi;

/**
 * Rewrites declared `/assets/<id>` CSS `url()`, `src()`, and `image-set()` tokens.
 * Upstream CSS validation (`tailwind-css.ts` + `assertAllowedAssetUrl` in
 * `css-asset-allowlist.ts`) rejects `@import` rules and any non-canonical
 * `/assets/<id>` reference (including query/hash suffixes or undeclared IDs)
 * before stylesheets reach this rewriter.
 */
export function rewriteCssDeclaredAssetUrls(
  cssText: string,
  assetBasePrefix: string,
  declaredAssetIds: ReadonlySet<string>
): string {
  if (declaredAssetIds.size === 0) return cssText;
  const normalizedBase = assetBasePrefix.replace(/\/+$/, '');
  const resolveRewritten = (rawToken: string): string | null => {
    const trimmed = decodeCssEscapes(rawToken).replace(
      /^[ \t\r\n\f]+|[ \t\r\n\f]+$/g,
      ''
    );
    if (!trimmed.startsWith('/assets/')) return null;
    const assetId = trimmed.slice('/assets/'.length);
    return declaredAssetIds.has(assetId)
      ? `${normalizedBase}/assets/${assetId}`
      : null;
  };
  const tokenRe =
    /("(?:[^"\\]|\\[\s\S])*"|'(?:[^'\\]|\\[\s\S])*'|\/\*[\s\S]*?(?:\*\/|$))|\b(url|src)\(\s*(?:"((?:[^"\\]|\\[\s\S])*)"|'((?:[^'\\]|\\[\s\S])*)'|([^'")\s]+))\s*\)/gi;
  const out = cssText.replace(
    tokenRe,
    (
      full,
      strOrComment: string | undefined,
      fnName: string | undefined,
      dq: string | undefined,
      sq: string | undefined,
      u: string | undefined
    ) => {
      if (strOrComment !== undefined || !fnName) return full;
      const rewritten = resolveRewritten(dq ?? sq ?? u ?? '');
      if (!rewritten) return full;
      if (dq !== undefined) return `${fnName}("${rewritten}")`;
      if (sq !== undefined) return `${fnName}('${rewritten}')`;
      return `${fnName}(${rewritten})`;
    }
  );

  const imageSetScanRe =
    /("(?:[^"\\]|\\[\s\S])*"|'(?:[^'\\]|\\[\s\S])*'|\/\*[\s\S]*?(?:\*\/|$))|((?:-[a-z]+-)?image-set\s*\()/gi;
  const imageSetStarts = Array.from(out.matchAll(imageSetScanRe)).filter(
    (m) => m[2] !== undefined
  );
  if (imageSetStarts.length === 0) return out;
  let cursor = 0;
  let rebuilt = '';
  for (const startMatch of imageSetStarts) {
    const matchStart = startMatch.index ?? 0;
    if (matchStart < cursor) continue;
    const bodyStart = matchStart + startMatch[0].length;
    let idx = bodyStart;
    let depth = 1;
    while (idx < out.length && depth > 0) {
      const ch = out[idx];
      if (ch === '\\') {
        idx += 2;
        continue;
      }
      if (ch === '"' || ch === "'") {
        const quote = ch;
        idx += 1;
        while (idx < out.length && out[idx] !== quote) {
          idx += out[idx] === '\\' ? 2 : 1;
        }
        idx += 1;
        continue;
      }
      if (ch === '(') depth += 1;
      else if (ch === ')') depth -= 1;
      idx += 1;
    }
    const bodyEnd = depth === 0 ? idx - 1 : Math.min(idx, out.length);
    const rawBody = out.slice(bodyStart, Math.max(bodyStart, bodyEnd));
    const rewrittenBody = rawBody.replace(
      IMAGE_SET_TOKEN_RE,
      (tok, dq: string | undefined, sq: string | undefined) => {
        const rawStr = dq ?? sq;
        if (rawStr === undefined) return tok;
        const rewritten = resolveRewritten(rawStr);
        if (!rewritten) return tok;
        return dq !== undefined ? `"${rewritten}"` : `'${rewritten}'`;
      }
    );
    rebuilt += out.slice(cursor, bodyStart) + rewrittenBody;
    cursor = Math.max(bodyStart, bodyEnd);
  }
  rebuilt += out.slice(cursor);
  return rebuilt;
}

export function rewriteJsDeclaredAssetUrls(
  jsCode: string,
  assetBasePrefix: string,
  declaredAssetIds: ReadonlySet<string>
): string {
  if (declaredAssetIds.size === 0) return jsCode;
  const normalizedBase = assetBasePrefix.replace(/\/+$/, '');
  return jsCode.replace(
    /(?<!\\)(["'`])\/assets\/([a-z0-9-]{1,80})((?:[?#][^"'`\\\s<>]*)?)\1/g,
    (full, quote: string, assetId: string, suffix: string) =>
      declaredAssetIds.has(assetId)
        ? `${quote}${normalizedBase}/assets/${assetId}${suffix}${quote}`
        : full
  );
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function rewriteBundleDeclaredAssetSpans(
  jsCode: string,
  assetMapSentinel: string,
  assetBasePrefix: string,
  declaredAssetIds: ReadonlySet<string>
): string {
  if (declaredAssetIds.size === 0) return jsCode;
  const normalizedBase = assetBasePrefix.replace(/\/+$/, '');
  const withLiterals = rewriteJsDeclaredAssetUrls(
    jsCode,
    normalizedBase,
    declaredAssetIds
  );
  const sentinelPrefix = `${assetMapSentinel.replace(/\/+$/, '')}/assets/`;
  if (!withLiterals.includes(sentinelPrefix)) return withLiterals;
  const sentinelRe = new RegExp(
    `${escapeRegExp(sentinelPrefix)}([a-z0-9-]{1,80})(?=["'\`?#\\\\\\s)]|$)`,
    'g'
  );
  return withLiterals.replace(sentinelRe, (full, assetId: string) =>
    declaredAssetIds.has(assetId) ? `${normalizedBase}/assets/${assetId}` : full
  );
}
