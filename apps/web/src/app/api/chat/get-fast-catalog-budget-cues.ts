import { isStandaloneNairaBudget } from './is-standalone-naira-budget';

const BUDGET_CUE =
  /\b(?:under|below|budget(?:\s+(?:of|is))?|within|less\s+than|(?:no|not)\s+more\s+than|up\s+to|at\s+most|maximum|max|between)(?=\s|[^\p{L}_]|$)|\b(?:will|would|can|could)(?:\s+(?:my|our))?(?=\s+(?:(?:\p{Sc}|[a-z]{1,3})\s*)?\d[\d,.]*(?:\s*(?:million|thousand|[km]))?(?:\s*(?:naira|[a-z]{3}))?\s+cover\b)/giu;
const NON_MONETARY_LIMIT =
  /^\s*\d+(?:\.\d+)?\s*(?:%|percent\b|(?:[gt]i?b|gigabytes?|terabytes?|(?:battery\s+)?cycles?)\b)/i;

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
  return [...text.matchAll(BUDGET_CUE)].flatMap((match) => {
    const [phrase] = match;
    const start = match.index;
    const amountStart = start + phrase.length;
    if (NON_MONETARY_LIMIT.test(text.slice(amountStart))) return [];
    return [
      {
        phrase,
        start,
        amountSpan(consumed: number) {
          const end = amountStart + consumed;
          const verb = /^(?:will|would|can|could)\b/i.test(phrase)
            ? /^\s+cover\b/i.exec(text.slice(end))?.[0]
            : undefined;
          return { start, end: end + (verb?.length ?? 0) };
        },
      },
    ];
  });
}
