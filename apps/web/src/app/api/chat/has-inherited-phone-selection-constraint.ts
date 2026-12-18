import { getOgabasseyComparisonClause } from './get-ogabassey-comparison-clause';
import { getOgabasseyPhoneSpecTopic } from './get-ogabassey-phone-spec-topic';
import { hasUnsupportedPhoneSelection } from './has-unsupported-phone-selection';
import { matchOgabasseyPhoneModels } from './match-ogabassey-phone-models';
import { splitSharedPhoneComparisonOptions } from './split-shared-phone-comparison-options';

export function hasInheritedPhoneSelectionConstraint(
  latest: string,
  [priorRequest, ...refinements]: readonly string[],
  model: string,
  index: number
) {
  if (
    !priorRequest ||
    matchOgabasseyPhoneModels(latest).some((mention) => mention.model === model)
  )
    return false;
  const previous = matchOgabasseyPhoneModels(priorRequest);
  const matchingIndex = previous.findIndex(
    (mention) => mention.model === model
  );
  if (matchingIndex === -1) return false;
  const sameModel =
    previous.length === 2 && previous[0].model === previous[1].model;
  const position = sameModel
    ? /\b(?:second|latter)\b/i.test(latest)
      ? 1
      : index
    : matchingIndex;
  const { scoped, shared } =
    previous.length === 2
      ? splitSharedPhoneComparisonOptions(priorRequest)
      : { scoped: priorRequest, shared: '' };
  const clause =
    previous.length === 2
      ? getOgabasseyComparisonClause(scoped, previous, position)
      : scoped;
  return [clause, shared, ...refinements].some((turn) =>
    hasUnsupportedPhoneSelection(
      turn,
      getOgabasseyPhoneSpecTopic(turn) ?? undefined
    )
  );
}
