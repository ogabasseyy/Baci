import { getOgabasseyComparisonClause } from './get-ogabassey-comparison-clause';
import { parseRequestedPhoneOptions } from './ogabassey-phone-options';

export function getOgabasseyComparisonOptions(
  ...args: Parameters<typeof getOgabasseyComparisonClause>
) {
  return parseRequestedPhoneOptions(getOgabasseyComparisonClause(...args));
}
