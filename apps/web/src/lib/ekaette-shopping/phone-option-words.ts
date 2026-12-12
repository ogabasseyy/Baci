export const phoneOptionWords = (value: string) =>
  ` ${value
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .replace(/\bgrey\b/g, 'gray')
    .trim()} `;
