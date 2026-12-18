import { fillMissingOptions } from './fill-ogabassey-phone-options';
import { getOgabasseyComparisonClause } from './get-ogabassey-comparison-clause';
import { parseRequestedPhoneOptions } from './parse-requested-phone-options';
import { splitSharedPhoneComparisonOptions } from './split-shared-phone-comparison-options';

export function getOgabasseyComparisonOptions(
  ...[text, models, position]: Parameters<typeof getOgabasseyComparisonClause>
) {
  const { scoped, shared } = splitSharedPhoneComparisonOptions(text);
  return fillMissingOptions(
    parseRequestedPhoneOptions(
      getOgabasseyComparisonClause(scoped, models, position)
    ),
    parseRequestedPhoneOptions(shared)
  );
}
