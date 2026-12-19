import { FAST_CATALOG_AMOUNT } from '@/config/fast-catalog-amount';
import { isStandaloneNairaBudget } from './is-standalone-naira-budget';
import { readFastCatalogCurrencySuffix } from './read-fast-catalog-currency-suffix';
import { readFastCatalogCurrencyToken } from './read-fast-catalog-currency-token';

const RELATIVE_BUDGET_AMOUNT = String.raw`(?:\s*[,;]\s*|\s+)(?:which|that)\s+is\b`;
const BUDGET_AMOUNT_INTRO = String.raw`(?:\s+(?:of|is|at(?!\s+most\b))\b|\s*[:=]|${RELATIVE_BUDGET_AMOUNT})`;
const BUDGET_CUE = new RegExp(
  String.raw`\bbudget(?:\s+(?:limit|cap|ceiling))?\b${BUDGET_AMOUNT_INTRO}?|\b(?:under|below|within|less\s+than|(?:no|not)\s+more\s+than|up\s+to|at\s+most|maximum|max|between)(?=\s|[^\p{L}_]|$)|\b(?:will|would|can|could)(?:\s+(?:my|our))?(?=\s+(?:(?:\p{Sc}|[a-z]{1,3})\s*)?\d[\d,.]*(?:\s*(?:million|thousand|[km]))?(?:\s*(?:naira|[a-z]{3}))?\s+cover\b)`,
  'giu'
);
const NON_MONETARY_LIMIT =
  /^\s*(?:all\s+)?(?:top\s+\d{1,3}\s+(?:models?|options?|products?|phones?|laptops?|tablets?|choices?|results?|picks?)\b|[2-5]g\b|(?:19|20)\d{2}\s+models?\b|(?:\d{1,2}(?:\.\d+)?k|\d{3,4}p)\s+(?:display|screen|panel|resolution|monitor|(?:am)?oled|qled|hdr|uhd|lcd)\b|\d+(?:\.\d+)?\s*[-–—]?\s*(?:[%"”″]|(?:percent|[gt]i?b|gigabytes?|terabytes?|mah|mp|megapixels?|hz|watts?|inch(?:es)?|cm|mm|centimet(?:er|re)s?|millimet(?:er|re)s?|cores?|threads?|(?:e-?)?sims?(?:\s+slots?)?|(?:(?:front|rear|main|selfie)\s+)?cameras?|lenses|(?:battery\s+)?cycles?)\b))/i;
const BUDGET_DETERMINER = String.raw`(?:my|our|your|that|this|the(?:\s+same)?)\s+`;
// A determiner is part of a standalone budget declaration. The rest
// of a nonempty product or personal clause cannot be discarded.
const budgetDeterminer = new RegExp(`^${BUDGET_DETERMINER}$`, 'iu');
export function isBudgetRemainder(value: string) {
  const residual = value
    .trim()
    .replace(/[.!?]+$/u, '')
    .trim();
  return !residual || budgetDeterminer.test(`${residual} `);
}
const ORIGINAL_REFERENCE_FORMS = String.raw`(?:within|in|fits?|meets?|up\s+to|at\s+most|(?:no|not)\s+more\s+than)`;
const ORIGINAL_REFERENCE = new RegExp(`^${ORIGINAL_REFERENCE_FORMS}\\b`, 'i');
const NEGATED_PREFIX =
  /\b(?:not|no|never|without|avoid|don['’]?t)\s{1,32}(?:the\s{1,32})?$/i;
const EXISTING_BUDGET_REFERENCE = new RegExp(
  String.raw`\b(?:(?:${ORIGINAL_REFERENCE_FORMS}|under|below|less\s+than)\s+(?:${BUDGET_DETERMINER})?|(?:for|about|with|on|using|given)\s+${BUDGET_DETERMINER}|(?:the\s+)?same\s+)budget(?:\s+(?:limit|cap|ceiling))?\b(?:\s+as\s+(?:before|earlier|previously(?:\s+(?:shared|mentioned|discussed|stated))?|(?:the\s+)?last\s+time)\b)?`,
  'gi'
);
const STRICT_REFERENCE_PREFIX = new RegExp(
  String.raw`\b(?:under|below|less\s+than)\s+(?:${BUDGET_DETERMINER})?$`,
  'i'
);
const LEADING_BUDGET_INTRO = new RegExp(`^${BUDGET_AMOUNT_INTRO}`, 'iu');
const APPOSITIVE_SEPARATOR = /^\s*[,–—(-]/u;
const APPOSITIVE_MARKED_AMOUNT =
  /^\s*(?:\p{Sc}|[a-z]{1,3}\s*\d|\d{1,3}(?:,\d{3})+|\d{4,}|\d+(?:\.\d+)?\s*(?:[km]|thousand|million|naira|ngn)\b)/iu;
const BARE_BUDGET_CUE = /^budget(?:\s+(?:limit|cap|ceiling))?$/i;
const BARE_MODEL_YEAR = /^\s*(?:19|20)\d{2}[)\s.!?]*$/;

function startsBudgetAmount(text: string) {
  const currency = readFastCatalogCurrencyToken(text, true);
  return (
    /^\s*\p{Sc}/u.test(text) ||
    /^\s*(?:n(?=\d))?\d/iu.test(text.slice(currency?.length ?? 0))
  );
}

function readAppositiveBudgetIntro(text: string) {
  const separator = APPOSITIVE_SEPARATOR.exec(text)?.[0];
  if (!separator) return '';
  const amountText = text.slice(separator.length);
  if (APPOSITIVE_MARKED_AMOUNT.test(amountText)) return separator;
  const amount =
    FAST_CATALOG_AMOUNT.exec(amountText) ?? /^\s*\d[\d.,]*/u.exec(amountText);
  return amount &&
    readFastCatalogCurrencySuffix(amountText.slice(amount[0].length)).tokens
      .length
    ? separator
    : '';
}

export function getFastCatalogBudgetCues(text: string) {
  if (isStandaloneNairaBudget(text)) {
    return {
      referenceSpans: [],
      cues: [
        {
          phrase: '',
          between: false,
          label: false,
          start: 0,
          exclusive: false,
          amountSpan: () => ({ start: 0, end: text.length }),
        },
      ],
    };
  }
  const referenceSpans = [...text.matchAll(EXISTING_BUDGET_REFERENCE)].flatMap(
    ({ 0: reference, index: start }) => {
      if (NEGATED_PREFIX.test(text.slice(Math.max(0, start - 80), start)))
        return [];
      const end = start + reference.length;
      const tail = text.slice(end);
      const explicitAmount = LEADING_BUDGET_INTRO.exec(tail)?.[0];
      const intro = explicitAmount ?? readAppositiveBudgetIntro(tail);
      const amount = tail.slice(intro.length);
      return !NON_MONETARY_LIMIT.test(amount) &&
        (explicitAmount ||
          (!BARE_MODEL_YEAR.test(amount) && startsBudgetAmount(amount)))
        ? []
        : [
            {
              start,
              end,
              comparison: /^(?:under|below|less\s+than)\b/i.test(reference)
                ? ('strict' as const)
                : ORIGINAL_REFERENCE.test(reference)
                  ? ('original' as const)
                  : undefined,
            },
          ];
    }
  );
  const cues = [...text.matchAll(BUDGET_CUE)].flatMap((match) => {
    const [cue] = match;
    const start = match.index;
    const phrase = BARE_BUDGET_CUE.test(cue)
      ? cue + readAppositiveBudgetIntro(text.slice(start + cue.length))
      : cue;
    const amountStart = start + phrase.length;
    if (
      referenceSpans.some(
        (reference) => start >= reference.start && start < reference.end
      )
    )
      return [];
    const tail = text.slice(amountStart);
    if (NON_MONETARY_LIMIT.test(tail)) return [];
    // A comparison has no monetary range unless the lower bound starts here.
    const between = cue.toLowerCase() === 'between';
    if (between && !startsBudgetAmount(tail)) return [];
    const label = /^budget\b/i.test(phrase);
    return [
      {
        phrase,
        start,
        label,
        between,
        exclusive:
          /^(?:under|below|less\s+than)$/i.test(phrase) ||
          (label &&
            STRICT_REFERENCE_PREFIX.test(
              text.slice(Math.max(0, start - 64), start)
            )),
        amountSpan(consumed: number) {
          const end = amountStart + consumed;
          const suffix = /^(?:will|would|can|could)\b/i.test(phrase)
            ? /^\s+cover\b/i.exec(text.slice(end))?.[0]
            : phrase.endsWith('(')
              ? /^\s*\)/.exec(text.slice(end))?.[0]
              : undefined;
          return { start, end: end + (suffix?.length ?? 0) };
        },
      },
    ];
  });
  // A label followed immediately by a comparator describes one operand.
  // Keep its complete span for search, and the inner comparator for price
  // checks and currency corrections. A value between cues separates them.
  const bounds: typeof cues = [];
  for (const cue of cues) {
    const previous = bounds.at(-1);
    if (
      previous?.label &&
      !text.slice(previous.start + previous.phrase.length, cue.start).trim() &&
      !cue.between
    ) {
      const start = previous.start;
      bounds[bounds.length - 1] = {
        ...cue,
        start,
        phrase: text.slice(start, cue.start + cue.phrase.length),
        amountSpan: (consumed: number) => ({
          ...cue.amountSpan(consumed),
          start,
        }),
      };
    } else bounds.push(cue);
  }
  return { cues: bounds, referenceSpans };
}
