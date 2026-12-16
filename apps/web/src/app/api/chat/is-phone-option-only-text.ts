const STANDALONE =
  /^(?:[\s.!?,:;+/–-]*\b(?:please|pls|thanks|and|or|in|with|a|an|the|one|ones|iphone|phone|yes|okay|actually|storage|capacity|condition|colour|color|finish|version|variant)\b)*[\s.!?,:;+/–-]*$/i;

export function isPhoneOptionOnlyText(text: string) {
  return STANDALONE.test(text);
}
