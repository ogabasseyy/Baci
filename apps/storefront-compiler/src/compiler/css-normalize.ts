import { decodeCssEscapes } from './css-escape-decoder';

function stripCssComments(rawCss: string): string {
  return rawCss.replace(
    /(\\([\s\S])|"(?:[^"\\]|\\[\s\S])*"|'(?:[^'\\]|\\[\s\S])*')|\/\*[\s\S]*?(?:\*\/|$)/g,
    (_match, kept: string | undefined) => (kept !== undefined ? kept : '/**/')
  );
}

export function normalizeCssForInspection(rawCss: string): {
  withoutComments: string;
  unescaped: string;
} {
  const withoutComments = stripCssComments(rawCss);
  return {
    withoutComments,
    unescaped: decodeCssEscapes(withoutComments),
  };
}
