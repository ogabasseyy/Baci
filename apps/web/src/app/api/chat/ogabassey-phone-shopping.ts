import type { ChatProductResult } from '@/ai/chat-product-result';
import type { EkaetteProductSpecResult } from '@/ai/ekaette-product-research';
import type { ChatwootProductCard } from '@/lib/chatwoot/product-card-projection';
import type { compileShoppingIntent } from '@/lib/ekaette-shopping/compile-shopping-intent';
import type { DecisionContext } from '@/lib/ekaette-shopping/rank-phone-specs';
import { resolvePhoneRequirementClauses } from '@/lib/ekaette-shopping/resolve-phone-requirement-clauses';
import type { PhoneAssessment } from '@/schemas/ekaette-phone-ranking';
import { answerFeatureQuestion } from './answer-feature-question';
import { describePhoneComparison } from './describe-phone-comparison';
import { analyzeFastCatalogBudget } from './fast-catalog-budget';
import type { FastCatalogReply } from './fast-catalog-reply';
import { getOgabasseyComparisonBudgets } from './get-ogabassey-comparison-budgets';
import { getOgabasseyComparisonClause } from './get-ogabassey-comparison-clause';
import { getOgabasseyPhoneSpecTopic } from './get-ogabassey-phone-spec-topic';
import { hasInheritedPhoneSelectionConstraint } from './has-inherited-phone-selection-constraint';
import { hasUnsupportedPhoneSelection } from './has-unsupported-phone-selection';
import { inspectPhoneOptions } from './inspect-phone-options';
import { isMatchingPhoneListing } from './is-matching-phone-listing';
import { matchOgabasseyPhoneModels } from './match-ogabassey-phone-models';
import { resolveConversationBudgetLimit } from './ogabassey-catalog-agent-budget';
import { summarizePhoneFacts } from './ogabassey-phone-facts';
import { resolvePhoneIntent } from './ogabassey-phone-intent';
import type { PhoneShoppingResult } from './phone-shopping-result';
import { presentPhoneShoppingReply } from './present-phone-shopping-reply';
import { rankPhoneListings } from './rank-phone-listings';

import { scorePhoneListing } from './score-phone-listing';
import { searchOgabasseyPhoneListings } from './search-ogabassey-phone-listings';

const LISTING_QUESTION =
  /\b(?:how much|price|costs?|in stock|availability|available|(?:do|can) you (?:have|sell|carry|get)|you (?:get|dey sell)|buy)\b/i;

type InspectedPhoneCard = ChatwootProductCard & {
  inventory?: { managed: boolean; quantity: number | null };
};

export async function answerPhoneShopping(input: {
  messages: Parameters<typeof resolvePhoneIntent>[0];
  currency: string;
  plannedIntent?: NonNullable<ReturnType<typeof compileShoppingIntent>>;
  search: (model: string, maxPrice?: number) => Promise<ChatProductResult[]>;
  findProduct?: (id: string) => Promise<ChatProductResult | null>;
  inspect: (
    slug: string
  ) => Promise<InspectedPhoneCard | 'unsupported_condition_offers' | null>;
  recommend?: (
    evidence: readonly [EkaetteProductSpecResult, EkaetteProductSpecResult],
    context: DecisionContext
  ) => Promise<0 | 1 | null | PhoneAssessment>;
  research?: (
    product: ChatProductResult,
    topic: EkaetteProductSpecResult['topic']
  ) => Promise<EkaetteProductSpecResult | null>;
}): Promise<FastCatalogReply | null> {
  const intent = input.plannedIntent ?? resolvePhoneIntent(input.messages);
  if (!intent) return null;
  if (intent.compareWithMissingReference || !intent.targets.length) {
    return {
      events: [],
      text: 'Which phone do you mean? Tell me which model, or say first or second if we just compared two.',
    };
  }
  const parsedBudget = analyzeFastCatalogBudget(intent.latest, input.currency);
  const budget = input.plannedIntent ? undefined : parsedBudget;
  if (
    budget?.invalid ||
    budget?.unsupportedCurrency ||
    budget?.ambiguousCurrency
  )
    return null;
  const budgetLimit = input.plannedIntent
    ? input.plannedIntent.budget
    : (budget?.price ??
      resolveConversationBudgetLimit(input.messages, input.currency, 'phone'));
  if (
    parsedBudget.referencesPriorBudget &&
    !budgetLimit &&
    !intent.targets.every(
      (model, index) => input.plannedIntent?.selectionFor(model, index).budget
    )
  ) {
    return { events: [], text: 'What is your maximum budget?' };
  }
  const { topic } = intent;
  const qualitativeComparison =
    topic &&
    intent.targets.length === 2 &&
    (input.plannedIntent?.qualitative ??
      /\b(?:best|better|stronger|longer|faster|superior)\b/i.test(
        intent.latest
      ));
  if (!input.plannedIntent && qualitativeComparison && !budgetLimit)
    return null;
  const named = matchOgabasseyPhoneModels(intent.latest);
  const clauses =
    named.length === 2 && intent.targets.length === 2
      ? intent.targets.map((_, index) =>
          getOgabasseyComparisonClause(intent.latest, named, index)
        )
      : [];
  const perPhoneBudget = input.plannedIntent
    ? undefined
    : getOgabasseyComparisonBudgets(
        clauses,
        named[0]?.end ?? 0,
        input.currency
      );
  if (perPhoneBudget === null) return null;
  const money = new Intl.NumberFormat('en-NG', {
    style: 'currency',
    currency: input.currency,
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  });
  const research = (product: ChatProductResult) =>
    topic ? input.research?.(product, topic).catch(() => null) : undefined;
  const requirementClauses = clauses.length
    ? resolvePhoneRequirementClauses(intent.latest, intent.targets)
    : [];
  const results = await Promise.all(
    intent.targets.map(async (model, index): Promise<PhoneShoppingResult> => {
      const selection = intent.selectionFor(model, index);
      const clause = requirementClauses[index];
      const unsupportedSelection = input.plannedIntent
        ? input.plannedIntent.selectionFor(model, index).unverifiedRequirements
        : clause
          ? hasUnsupportedPhoneSelection(
              clause,
              getOgabasseyPhoneSpecTopic(clause) ?? undefined
            )
          : intent.unsupportedSelection ||
            hasInheritedPhoneSelectionConstraint(
              intent.latest,
              intent.inheritedRequests,
              model,
              index
            );
      const limit = perPhoneBudget
        ? perPhoneBudget[index]
        : (input.plannedIntent?.selectionFor(model, index).budget ??
          budgetLimit);
      const id = input.plannedIntent?.productIdFor(index);
      const pinned = id && (await input.findProduct?.(id).catch(() => null));
      const verifiedPin =
        pinned &&
        pinned.id === id &&
        isMatchingPhoneListing(pinned, model) &&
        scorePhoneListing(pinned, selection) !== null
          ? pinned
          : undefined;
      const { listings, incomplete } = verifiedPin
        ? { listings: [verifiedPin], incomplete: false }
        : await searchOgabasseyPhoneListings(
            model,
            selection,
            input.search,
            limit
          );
      const unavailable = () => ({
        line: `I couldn’t check the catalog for ${model} right now.`,
        catalogUnavailable: true,
        products: [],
        recheckedProductId: verifiedPin?.id,
      });
      const { modelFound, tied, alternatives } = rankPhoneListings(
        listings,
        model,
        selection
      );
      const [preferred] = tied;
      if (!preferred && incomplete) return unavailable();
      if (!preferred && modelFound) {
        return {
          line: `I couldn’t verify that configuration for ${model}.`,
          products: [],
        };
      }
      if (!preferred) {
        return {
          line: `I couldn’t confirm a listing for ${model} in our catalog.`,
          products: [],
        };
      }
      const inspectListing = async (candidate: ChatProductResult) => {
        const identifier = candidate.slug || candidate.id;
        const card = unsupportedSelection
          ? null
          : await input.inspect(identifier).catch(() => null);
        return {
          candidate,
          unsupported: card === 'unsupported_condition_offers',
          inventory:
            card && card !== 'unsupported_condition_offers'
              ? card.inventory
              : undefined,
          facts:
            card && card !== 'unsupported_condition_offers'
              ? summarizePhoneFacts(card, selection, limit, money)
              : null,
        };
      };
      const pendingSpec =
        tied.length === 1 && !alternatives.length && !unsupportedSelection
          ? research(preferred)
          : undefined;
      const inspection = await inspectPhoneOptions({
        preferred,
        tied,
        checkTies:
          !unsupportedSelection &&
          Boolean(
            limit ||
              selection.storage.length ||
              selection.colors.length ||
              selection.conditions.length
          ),
        alternatives: unsupportedSelection ? [] : alternatives,
        inspect: inspectListing,
      });
      if (inspection.status === 'ambiguous' && !incomplete) {
        const exactModel = tied.every(({ name }) =>
          matchOgabasseyPhoneModels(name).every(
            (match) => match.model === model
          )
        );
        const canResearchModel = Boolean(topic && input.research && exactModel);
        return {
          line:
            !canResearchModel || limit || LISTING_QUESTION.test(intent.latest)
              ? `I found several listings for ${model}. Which edition, storage, condition, or color are you looking for?`
              : '',
          ...(canResearchModel
            ? { spec: await research(preferred), productName: preferred.name }
            : {}),
          products: [],
        };
      }
      if (inspection.status !== 'inspected') return unavailable();
      const listing = inspection.value;
      const { candidate: product, facts, inventory } = listing;
      if (incomplete && facts?.min === undefined) return unavailable();
      const spec = await (pendingSpec ?? research(product));
      return {
        facts,
        spec,
        unsupportedOffers: listing.unsupported,
        line:
          facts?.line ??
          (listing.unsupported
            ? `${product.name} is listed. I couldn’t verify its condition-specific prices or stock. Open the product to check its options.`
            : `${product.name} is listed. I couldn’t verify its current price and stock. Open the product to check its options.`),
        productName: product.name,
        recheckedProductId: verifiedPin?.id,
        products:
          facts?.min === undefined
            ? []
            : [
                {
                  ...product,
                  price: facts.min,
                  manage_stock: inventory?.managed ?? product.manage_stock,
                  stock: inventory?.quantity ?? null,
                },
              ],
      };
    })
  );
  if (
    results.some(({ unsupportedOffers }) => unsupportedOffers) &&
    !results.some(({ facts }) => facts)
  )
    return null;
  const [first, second] = results;
  if (
    !input.plannedIntent &&
    qualitativeComparison &&
    (first?.facts?.min !== undefined) === (second?.facts?.min !== undefined)
  )
    return null;
  const decision = await answerFeatureQuestion(results, input, money);
  const { pick, featureChoice } = decision;
  if (pick) return pick;
  const comparingStorage =
    input.plannedIntent?.compareStorage ??
    (/\b(?:which|compare|more|most|larger)\b/i.test(intent.latest) &&
      /\bstorage\b/i.test(intent.latest));
  const comparisonLines = describePhoneComparison({
    first,
    second,
    comparingStorage,
    money,
    comparePrice:
      !topic || /\b(?:price|cost|cheaper|how much)\b/i.test(intent.latest),
    compareSameModel: intent.targets[0] === intent.targets[1],
    qualitativeComparison: Boolean(qualitativeComparison),
    hasBudget: Boolean(budgetLimit),
    featureChoice,
  });
  return presentPhoneShoppingReply(results, comparisonLines, topic);
}
