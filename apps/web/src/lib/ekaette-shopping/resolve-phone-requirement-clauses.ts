import { normalizeCatalogModelPunctuation } from '@/app/api/chat/fast-catalog-language';
import { getMixedPhoneComparisonClauses } from '@/app/api/chat/get-mixed-phone-comparison-clauses';
import { getOgabasseyComparisonClause } from '@/app/api/chat/get-ogabassey-comparison-clause';
import { getReferencedPhoneComparisonClauses } from '@/app/api/chat/get-referenced-phone-comparison-clauses';
import { matchOgabasseyPhoneModels } from '@/app/api/chat/match-ogabassey-phone-models';

export function resolvePhoneRequirementClauses(
  latest: string,
  models: readonly string[]
): string[] {
  const text = normalizeCatalogModelPunctuation(latest);
  const named = matchOgabasseyPhoneModels(text);
  const shared = /\b(?:both|each)\b/i.test(
    text.replace(/\bcompare both\b/i, '')
  );
  if (models.length !== 2 || shared) return models.map(() => text);
  if (named.length === 2)
    return models.map((_, index) =>
      getOgabasseyComparisonClause(text, named, index)
    );
  if (named.length === 1 && models.includes(named[0].model)) {
    return (
      getMixedPhoneComparisonClauses(text, named[0], models) ??
      (named[0].model === models[1]
        ? getReferencedPhoneComparisonClauses(text)
        : undefined) ??
      models.map((model) => (model === named[0].model ? text : ''))
    );
  }
  return models.map(() => text);
}
