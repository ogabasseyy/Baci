const BUDGET_CUE =
  /\b(?:under|below|budget(?:\s+(?:of|is))?|within|less\s+than|up\s+to|at\s+most|maximum|max|between)(?=\s|[^\p{L}_]|$)|\b(?:will|would|can|could)(?:\s+(?:my|our))?(?=\s+(?:(?:\p{Sc}|[a-z]{1,3})\s*)?\d[\d,.]*(?:\s*(?:million|thousand|[km]))?(?:\s*(?:naira|[a-z]{3}))?\s+cover\b)/giu;
const AMOUNT = String.raw`(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?(?:\s*(?:million|thousand|[km]))?`;
const NAIRA_PREFIX = String.raw`(?:₦|ngn|n(?=\d))\s*`;
const NAIRA_SUFFIX = String.raw`\s*(?:₦|ngn|naira)`;
const STANDALONE_BUDGET = new RegExp(
  String.raw`^\s*(?:${NAIRA_PREFIX}${AMOUNT}(?:${NAIRA_SUFFIX})?|${AMOUNT}${NAIRA_SUFFIX})\s*[.!]?\s*$`,
  'i'
);

export function isStandaloneNairaBudget(text: string): boolean {
  return text.length <= 64 && STANDALONE_BUDGET.test(text);
}

export function getFastCatalogBudgetCues(text: string) {
  if (isStandaloneNairaBudget(text)) {
    return [
      {
        phrase: '',
        start: 0,
        amountSpan: () => ({ start: 0, end: text.length }),
      },
    ];
  }
  return Array.from(text.matchAll(BUDGET_CUE), (match) => {
    const [phrase] = match;
    const start = match.index;
    return {
      phrase,
      start,
      amountSpan(consumed: number) {
        const end = start + phrase.length + consumed;
        const verb = /^(?:will|would|can|could)\b/i.test(phrase)
          ? /^\s+cover\b/i.exec(text.slice(end))?.[0]
          : undefined;
        return { start, end: end + (verb?.length ?? 0) };
      },
    };
  });
}
