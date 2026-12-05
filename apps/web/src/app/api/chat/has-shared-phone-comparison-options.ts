export function hasSharedPhoneComparisonOptions(text: string) {
  // “Compare both” chooses the operands. A separate “both” or “each” applies to their options.
  return /\b(?:both|each)\b/i.test(text.replace(/\bcompare\s+both\b/gi, ''));
}
