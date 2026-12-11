import { isPhoneOptionExcluded } from './is-phone-option-excluded';
import { matchOgabasseyPhoneModels } from './match-ogabassey-phone-models';

const REFERENCE =
  /\b(?:it|them|they|both|each|(?:that|this|which) (?:one|phone)|(?:that|this)(?=\s+(?:(?:(?:currently|still)\s+)?(?:available|in stock)\s+)?(?:in|with)\b)|(?:first|second|former|latter)(?: (?:one|phone|option|model))?)\b/gi;
const BETWEEN =
  /^(?:[\s,/:+–-]*\b(?:a|an|the|apple|and|or|but|in|with|on|is|are|that|must|should|be|has|have|available|come|comes|stock|currently|still|only|please|storage|colou?rs?|condition|capacity|version|option|finish|of|preferably|ideally|(?:i|we)(?:\s+(?:want|need|prefer)|(?:\s+would|['’]d)\s+(?:like|prefer)))\b)*[\s,/:+–-]*$/i;
const AFTER =
  /^(?:(?:\s+(?:in|with)\b)?\s*(?:[.,!?;:]|$)|\s+(?:and|or|but|thanks|please|instead|now|today|currently|in stock|available|(?:of )?storage|capacity|version|variant|finish|colou?rs?|condition|under|below|within|cost|price)\b)/i;
const STANDALONE =
  /^(?:[\s.!?,:;+/–-]*\b(?:please|pls|thanks|and|or|in|a|an|the|one|ones|iphone|phone|yes|okay|actually|storage|capacity|condition|colour|color|finish|version|variant)\b)*[\s.!?,:;+/–-]*$/i;

// A stock question can describe the active phone by its options alone.
const IMPLICIT_STOCK_QUESTION =
  /^\s*(?:and\s+)?(?:is|are)\s+the\s+[\s,:/+–-]+(?:(?:one|version|variant)\s+)?\s*(?:(?:still|currently)\s+)?(?:in stock|available)(?:\s+or not)?[.?!\s]*$/i;

const IMPLICIT_PRICE_QUESTION =
  /^\s*(?:and\s+)?(?:how much (?:is|are)|what(?:['’]s| is) (?:the )?(?:price|cost) (?:of|for))\s+the\s+[\s,:/+–-]+(?:(?:one|version|variant)\s*)?[.?!\s]*$/i;

/** Recognize a selection from its attachment to the model or active choice. */
export function getPhoneOptionAttachment(
  text: string,
  omitOptions: (value: string) => string
) {
  const subjects = [
    ...matchOgabasseyPhoneModels(text),
    ...Array.from(text.matchAll(REFERENCE), ({ index, 0: reference }) => ({
      start: index,
      end: index + reference.length,
    })),
  ];
  const refinement = omitOptions(text).replace(
    /^\s*(?:i|we)\s+(?:want|need|prefer|would like)\b/i,
    ''
  );
  const standalone =
    STANDALONE.test(refinement) ||
    (!subjects.length &&
      (IMPLICIT_STOCK_QUESTION.test(refinement) ||
        IMPLICIT_PRICE_QUESTION.test(refinement)));
  return (start: number, end: number): boolean => {
    if (isPhoneOptionExcluded(text.slice(0, start))) return false;
    return (
      standalone ||
      subjects.some((subject) => {
        if (end <= subject.start) {
          const gap = text.slice(end, subject.start);
          return gap.length <= 48 && BETWEEN.test(omitOptions(gap));
        }
        if (start >= subject.end) {
          const gap = text.slice(subject.end, start);
          return (
            gap.length <= 48 &&
            BETWEEN.test(omitOptions(gap)) &&
            AFTER.test(omitOptions(text.slice(end, end + 96)))
          );
        }
        return false;
      })
    );
  };
}
