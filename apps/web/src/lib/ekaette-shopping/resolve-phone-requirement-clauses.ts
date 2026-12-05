import { normalizeCatalogModelPunctuation } from '@/app/api/chat/fast-catalog-language';
import { getMixedPhoneComparisonClauses } from '@/app/api/chat/get-mixed-phone-comparison-clauses';
import { getOgabasseyComparisonClause } from '@/app/api/chat/get-ogabassey-comparison-clause';
import { getReferencedPhoneComparisonClauses } from '@/app/api/chat/get-referenced-phone-comparison-clauses';
import { matchOgabasseyPhoneModels } from '@/app/api/chat/match-ogabassey-phone-models';
import { splitSharedPhoneComparisonOptions } from '@/app/api/chat/split-shared-phone-comparison-options';
import { splitOrdinalPhoneClauses } from './split-ordinal-phone-clauses';

export function resolvePhoneRequirementClauses(
  latest: string,
  models: readonly string[]
): string[] {
  const text = normalizeCatalogModelPunctuation(latest);
  if (models.length !== 2) return models.map(() => text);
  const { scoped, shared } = splitSharedPhoneComparisonOptions(text);
  const clauses = resolveScopedPhoneRequirementClauses(scoped, models);
  return shared ? clauses.map((clause) => `${clause}; ${shared}`) : clauses;
}

function resolveScopedPhoneRequirementClauses(
  text: string,
  models: readonly string[]
) {
  const named = matchOgabasseyPhoneModels(text);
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
  return (
    (!named.length ? splitOrdinalPhoneClauses(text) : undefined) ??
    models.map(() => text)
  );
}
