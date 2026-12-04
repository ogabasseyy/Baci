import type { EkaetteProductSpecResult } from '@/ai/ekaette-product-research';

export function hasUnsupportedPhoneSelection(
  text: string,
  topic?: EkaetteProductSpecResult['topic']
) {
  return (
    /\b(?:single.sim|unlocked|wi.?fi.only|exclude|except|without|not|refurbished)\b/i.test(
      text.replace(/\bor\s+not(?=\s*(?:[?.,!]|$))/gi, '')
    ) ||
    (topic === 'SIM and eSIM support' &&
      !/\b(?:support\w*|compatible|work\w*|does|capable)\b/i.test(text))
  );
}
