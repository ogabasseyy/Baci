import { getOgabasseyComparisonClause } from './get-ogabassey-comparison-clause';
import type { matchOgabasseyPhoneModels } from './match-ogabassey-phone-models';

const ORDER_REFERENCES = [
  /\b(?:the first|first(?=\s+(?:one|phone|model|option|under|below|within)\b)|former)\b/i,
  /\b(?:the second|second(?=\s+(?:one|phone|model|option|under|below|within)\b)|latter)\b/i,
];

export function getMixedPhoneComparisonClauses(
  text: string,
  named: ReturnType<typeof matchOgabasseyPhoneModels>[number],
  models: readonly (string | undefined)[]
): [string, string] | undefined {
  const [first, second] = models;
  if (models.length !== 2 || !first || !second || first === second) return;
  const namedIndex = models.indexOf(named.model);
  if (namedIndex < 0) return;
  const ordinal = ORDER_REFERENCES[1 - namedIndex].exec(text);
  if (!ordinal) return;
  const ordinalReference = {
    model: '',
    start: ordinal.index,
    end: ordinal.index + ordinal[0].length,
  };
  const namedFirst = named.start < ordinalReference.start;
  const references = namedFirst
    ? [named, ordinalReference]
    : [ordinalReference, named];
  const left = getOgabasseyComparisonClause(text, references, 0);
  const right = getOgabasseyComparisonClause(text, references, 1);
  return namedFirst === (namedIndex === 0) ? [left, right] : [right, left];
}
