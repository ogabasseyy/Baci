import { getOgabasseyComparisonClause } from './get-ogabassey-comparison-clause';
import { parsePhoneOptions } from './ogabassey-phone-options';

export function getOgabasseyComparisonOptions(
  ...args: Parameters<typeof getOgabasseyComparisonClause>
) {
  return parsePhoneOptions(getOgabasseyComparisonClause(...args));
}
