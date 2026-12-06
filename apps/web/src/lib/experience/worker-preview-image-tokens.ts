function escapeRegexLiteral(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function allocateNonCollidingAssetId(
  baseId: string,
  declaredAssetIds: ReadonlySet<string>,
  assetEntries: Readonly<Record<string, string>>
): string {
  let candidate = baseId;
  let suffix = 2;
  while (
    declaredAssetIds.has(candidate) ||
    Object.hasOwn(assetEntries, candidate)
  ) {
    candidate = `${baseId}-${suffix++}`;
  }
  return candidate;
}

export function parseSrcsetUrls(rawSrcset: string): string[] {
  const urls: string[] = [];
  const n = rawSrcset.length;
  let i = 0;
  while (i < n) {
    while (i < n && /[\s,]/.test(rawSrcset[i] ?? '')) i++;
    if (i >= n) break;
    const start = i;
    while (i < n && !/\s/.test(rawSrcset[i] ?? '')) i++;
    let url = rawSrcset.slice(start, i);
    if (url.endsWith(',')) {
      url = url.replace(/,+$/, '');
      if (url) urls.push(url);
      continue;
    }
    if (url) urls.push(url);
    let inParens = 0;
    while (i < n) {
      const ch = rawSrcset[i];
      i++;
      if (ch === '(') inParens++;
      else if (ch === ')' && inParens > 0) inParens--;
      else if (ch === ',' && inParens === 0) break;
    }
  }
  return urls;
}

export function replaceCompleteUrlTokens(
  html: string,
  rewrites: ReadonlyMap<string, string>
): string {
  if (rewrites.size === 0) return html;
  const tokenMap = new Map<string, string>();
  for (const [rawUrl, vaultUrl] of rewrites) {
    tokenMap.set(rawUrl, vaultUrl);
    const htmlEscaped = rawUrl.replace(/&/g, '&amp;');
    if (htmlEscaped !== rawUrl) tokenMap.set(htmlEscaped, vaultUrl);
    const jsonEscaped = rawUrl.replace(/&/g, '\\u0026');
    if (jsonEscaped !== rawUrl) tokenMap.set(jsonEscaped, vaultUrl);
  }
  const orderedTokens = [...tokenMap.keys()].sort(
    (a, b) => b.length - a.length
  );
  const pattern = new RegExp(
    `(?:${orderedTokens.map(escapeRegexLiteral).join('|')})(?=["'\`)\\s,<>\\\\]|&quot;|$)`,
    'g'
  );
  return html.replace(pattern, (matched) => tokenMap.get(matched) ?? matched);
}

export function stripUnretainedImageReferences(
  html: string,
  strippedUrls: ReadonlySet<string>
): string {
  if (strippedUrls.size === 0) return html;
  const blankMap = new Map<string, string>();
  for (const rawUrl of strippedUrls) blankMap.set(rawUrl, '');
  const cleared = replaceCompleteUrlTokens(html, blankMap);
  return cleared.replace(/<(?:img|source)\b[^>]*>/gi, (tag) =>
    tag
      .replace(/\s+src\s*=\s*(?:""|'')/gi, '')
      .replace(/\s+srcset\s*=\s*(?:""|''|"[,\s]*"|'[,\s]*')/gi, '')
  );
}
