/**
 * Strips CSS block comments and redundant whitespace from inline critical CSS
 * strings while preserving quoted string literals and selector/declaration
 * spacing needed by existing storefront style contracts.
 */
export function compactStorefrontLcpCss(css: string): string {
  const withoutComments = css.replace(
    /\/\*[\s\S]*?\*\/|("(?:\\.|[^"])*"|'(?:\\.|[^'])*')/g,
    (_match, quoted: string | undefined) => quoted ?? ''
  );

  return withoutComments
    .replace(
      /("(?:\\.|[^"])*"|'(?:\\.|[^'])*')|([^"']+)/g,
      (_match, quoted: string | undefined, plain: string | undefined) => {
        if (quoted) {
          return quoted;
        }
        return (plain ?? '')
          .replace(/\s+/g, ' ')
          .replace(/;\s+(?!\})/g, ';')
          .replace(/\}\s+/g, '}')
          .replace(/\(\s+/g, '(')
          .replace(/\s+\)/g, ')');
      }
    )
    .trim();
}
