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
