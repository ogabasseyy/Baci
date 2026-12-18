export function referencesPreviousComparison(text: string) {
  return /\b(?:compare (?:them|both)|which of (?:them|(?:the )?two|both))\b/i.test(
    text
  );
}
