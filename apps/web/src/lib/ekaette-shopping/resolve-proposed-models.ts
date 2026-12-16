import { normalizeCatalogModelPunctuation } from '@/app/api/chat/fast-catalog-language';
import { matchOgabasseyPhoneModels } from '@/app/api/chat/match-ogabassey-phone-models';
import type { ShoppingPlan } from '@/schemas/ekaette-shopping-plan';
import { verifiesFamilySuffix } from './verifies-family-suffix';

function exactModel(text: string) {
  const matches = matchOgabasseyPhoneModels(text);
  const [match] = matches;
  return matches.length === 1 && match?.start === 0 && match.end === text.length
    ? match.model
    : undefined;
}

export function resolveProposedModels(
  proposal: ShoppingPlan,
  latest: string,
  semanticPlan: boolean,
  firstTurn: boolean
) {
  const models = proposal.targets.map(({ model }) => exactModel(model));
  const raw = normalizeCatalogModelPunctuation(latest);
  const text =
    proposal.intent === 'recommend' || proposal.intent === 'compare'
      ? (verifiesFamilySuffix(models, raw, proposal.targets[1]?.colors) ?? raw)
      : raw;
  const named = matchOgabasseyPhoneModels(text);
  // No previous choice can exist on a first turn. Ignore positional hints
  // only when every identity is independently present in this request.
  const plan =
    semanticPlan &&
    proposal.intent === 'recommend' &&
    firstTurn &&
    named.length === models.length &&
    named.every((item, index) => item.model === models[index])
      ? {
          ...proposal,
          targets: proposal.targets.map((target) => ({
            ...target,
            reference: undefined,
          })),
        }
      : proposal;
  return { plan, models, named, text };
}
