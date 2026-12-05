import { getOgabasseyComparisonClause } from './get-ogabassey-comparison-clause';
import { parseRequestedPhoneOptions } from './parse-requested-phone-options';

export function getOgabasseyComparisonOptions(
  ...args: Parameters<typeof getOgabasseyComparisonClause>
) {
  return parseRequestedPhoneOptions(getOgabasseyComparisonClause(...args));
}
