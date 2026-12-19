import { getFastCatalogBudgetCues } from './get-fast-catalog-budget-cues';
import { getPhoneLookupSubject } from './get-phone-lookup-subject';
import { isPhoneOptionExcluded } from './is-phone-option-excluded';
import { isPhoneOptionOnlyText } from './is-phone-option-only-text';
import { matchOgabasseyPhoneModels } from './match-ogabassey-phone-models';
import { omitPhoneOptions } from './omit-phone-options';

const REFERENCE =
  /\b(?:it|(?<group>them|they|both|each)|(?:that|this|which) (?:one|phone)|(?:that|this)(?=$|\s+(?:(?:(?:currently|still)\s+)?(?:available|in stock)\s+)?(?:in|with)\b)|(?:first|second|former|latter)(?: (?:one|phone|option|model))?)\b/gi;
const BETWEEN =
  /^(?:[\s,/:+–-]*\b(?:a|an|the|apple|and|or|but|in|with|on|is|are|that|must|should|be|has|have|available|come|comes|stock|currently|still|only|please|storage|colou?rs?|condition|capacity|version|option|finish|of|preferably|ideally|(?:i|we)(?:\s+(?:want|need|prefer)|(?:\s+would|['’]d)\s+(?:like|prefer)))\b)*[\s,/:+–-]*$/i;
const AFTER =
  /^(?:(?:\s+(?:in|with)\b)?\s*(?:[.,!?;:]|$)|\s+(?:and|or|but|thanks|please|instead|now|today|currently|in stock|available|(?:of )?storage|capacity|version|variant|finish|colou?rs?|condition|under|below|within|cost|price)\b)/i;
// A complete trailing availability modifier belongs to the predicate.
// Never discard the remainder if it carries a further option value.
export function availabilityRemainder(remainder: string) {
  const boundary = AFTER.exec(remainder);
  return boundary &&
    !remainder
      .slice(boundary[0].length)
      .replace(/[.,!?;:]/gu, '')
      .trim()
    ? ''
    : remainder;
}
/** Recognize a selection from its attachment to the model or active choice. */
export function getPhoneOptionAttachment(
  text: string,
  omitOptions: (value: string) => string
) {
  const namedModels = matchOgabasseyPhoneModels(text);
  const subjects = [
    ...namedModels,
    ...Array.from(text.matchAll(REFERENCE), ({ index, 0: reference }) => ({
      start: index,
      end: index + reference.length,
    })),
  ];
  const refinement = omitOptions(text).replace(
    /^\s*(?:i|we)\s+(?:want|need|prefer|would like)\b/i,
    ''
  );
  const lookup = namedModels.length ? null : getPhoneLookupSubject(text);
  const standalone = isPhoneOptionOnlyText(refinement);
  const lookupOptions =
    lookup && isPhoneOptionOnlyText(omitOptions(lookup.value)) ? lookup : null;
  return (start: number, end: number): boolean => {
    if (isPhoneOptionExcluded(text.slice(0, start))) return false;
    return (
      standalone ||
      (lookupOptions &&
        start >= lookupOptions.start &&
        end <= lookupOptions.end) ||
      subjects.some((subject) => {
        if (end <= subject.start) {
          const gap = text.slice(end, subject.start);
          return gap.length <= 48 && BETWEEN.test(omitOptions(gap));
        }
        if (start >= subject.end) {
          const gap = text.slice(subject.end, start);
          const tail = omitOptions(text.slice(end, end + 96));
          return (
            gap.length <= 48 &&
            BETWEEN.test(omitOptions(gap)) &&
            (AFTER.test(tail) ||
              getFastCatalogBudgetCues(tail).cues.some(
                (cue) => tail.slice(0, cue.start).trim().toLowerCase() === 'for'
              ))
          );
        }
        return false;
      })
    );
  };
}

// A reference without a product name is an index into existing choices.
// Reuse the connector's reference grammar for both listing and budget slots.
export function readChoiceReference(text: string) {
  const refs = Array.from(text.matchAll(REFERENCE));
  if (
    refs.length !== 1 ||
    !isPhoneOptionOnlyText(omitPhoneOptions(text.replace(REFERENCE, ' ')))
  )
    return;
  return refs[0].groups?.group ? 'group' : 'single';
}

export function isChoiceReference(text: string) {
  return !!readChoiceReference(text);
}

// A leading card reference owns the product identity. The merchant's
// catalogue, rather than the device option grammar, owns its refinements.
export function merchantChoiceOperand(query: string) {
  const reference = readChoiceReference(query);
  if (reference) return { reference, refinements: '' };
  const refs = Array.from(query.matchAll(REFERENCE));
  if (refs.length !== 1) return;
  const [ref] = refs;
  const head = query.slice(0, ref.index + ref[0].length);
  const refinements = query.slice(head.length).trim();
  const kind = readChoiceReference(head);
  if (!kind || !refinements || !BETWEEN.test(query.slice(0, ref.index))) return;
  // A qualifier must attach to the card. Do not split a proper product
  // name that happens to begin with a position, such as First Aid Kit.
  const [link] = refinements.split(/\s+/u, 1);
  if (!BETWEEN.test(link)) return;
  return { reference: kind, refinements };
}
