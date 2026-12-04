import type { EkaetteProductSpecResult } from '@/ai/ekaette-product-research';

export function hasUnsupportedPhoneSelection(
  text: string,
  topic?: EkaetteProductSpecResult['topic']
) {
  return (
    /\b(?:single.sim|unlocked|wi.?fi.only|exclude|except|without|not|refurbished)\b/i.test(
      text.replace(/\bor\s+not(?=\s*(?:[?.,!]|$))/gi, '')
    ) ||
    (/\b(?:\d+\s*gb\s*(?:of\s+)?ram|(?:[1-9]|[12]\d|3[0-2])\s*gb\s*(?:of\s+)?memory)\b/i.test(
      text
    ) &&
      /\b(?:show|sell|buy|carry|stock|price|available|looking\s+for|i\s+(?:need|want)|how\s+much\s+is|do\s+you\s+have)\b/i.test(
        text
      )) ||
    (topic === 'SIM and eSIM support' &&
      !/\b(?:support\w*|compatible|work\w*|does|capable)\b/i.test(text))
  );
}
