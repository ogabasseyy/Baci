/**
 * Strips CSS block comments and redundant whitespace from inline critical CSS
 * strings while preserving selector/declaration spacing needed by existing
 * storefront style contracts.
 */
export function compactStorefrontLcpCss(css: string): string {
  return css
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\s+/g, ' ')
    .replace(/;\s+(?!\})/g, ';')
    .replace(/\}\s+/g, '}')
    .replace(/\(\s+/g, '(')
    .replace(/\s+\)/g, ')')
    .trim();
}
