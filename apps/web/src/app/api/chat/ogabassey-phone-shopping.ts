import type { ChatProductResult } from '@/ai/chat-product-result';
import type { EkaetteProductSpecResult } from '@/ai/ekaette-product-research';
import type { ChatwootProductCard } from '@/lib/chatwoot/product-card-projection';
import { UUID_PATTERN } from '@/lib/chatwoot/product-card-uuid-pattern';
import type { compileShoppingIntent } from '@/lib/ekaette-shopping/compile-shopping-intent';
import { createChatPresentationEventCollector } from './create-chat-presentation-event-collector';
import { describePhoneComparison } from './describe-phone-comparison';
import { analyzeFastCatalogBudget } from './fast-catalog-budget';
import { ACCESSORY_SIGNAL } from './fast-catalog-language';
import type { FastCatalogReply } from './fast-catalog-reply';
import { getOgabasseyComparisonBudgets } from './get-ogabassey-comparison-budgets';
import { getOgabasseyComparisonClause } from './get-ogabassey-comparison-clause';
import { getOgabasseyPhoneSpecTopic } from './get-ogabassey-phone-spec-topic';
import { hasInheritedPhoneSelectionConstraint } from './has-inherited-phone-selection-constraint';
import { hasUnsupportedPhoneSelection } from './has-unsupported-phone-selection';
import { inspectPhoneOptions } from './inspect-phone-options';
import { isOgabasseyPhonePart } from './is-ogabassey-phone-part';
import { matchOgabasseyPhoneModels } from './match-ogabassey-phone-models';
import { matchesPhoneModel } from './matches-phone-model';
import { resolveConversationBudgetLimit } from './ogabassey-catalog-agent-budget';
import { summarizePhoneFacts } from './ogabassey-phone-facts';
import { resolvePhoneIntent } from './ogabassey-phone-intent';
import { scorePhoneListing } from './score-phone-listing';
import { searchOgabasseyPhoneListings } from './search-ogabassey-phone-listings';

type InspectedPhoneCard = ChatwootProductCard & {
  inventory?: { managed: boolean; quantity: number | null };
};

export async function answerPhoneShopping(input: {
  messages: Parameters<typeof resolvePhoneIntent>[0];
  currency: string;
  plannedIntent?: NonNullable<ReturnType<typeof compileShoppingIntent>>;
  search: (model: string) => Promise<ChatProductResult[]>;
  findProduct?: (id: string) => Promise<ChatProductResult | null>;
  inspect: (
    slug: string
  ) => Promise<InspectedPhoneCard | 'unsupported_condition_offers' | null>;
  recommend?: (
    evidence: readonly [EkaetteProductSpecResult, EkaetteProductSpecResult]
  ) => Promise<0 | 1 | null>;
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
      text: 'Which phone do you mean? Send the model name, or say first or second if we just compared two.',
    };
  }
  const budget = analyzeFastCatalogBudget(intent.latest, input.currency);
  if (budget.invalid || budget.unsupportedCurrency || budget.ambiguousCurrency)
    return null;
  const budgetLimit = input.plannedIntent
    ? input.plannedIntent.budget
    : (budget.price ??
      resolveConversationBudgetLimit(input.messages, input.currency, 'phone'));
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
  const perPhoneBudget = getOgabasseyComparisonBudgets(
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
  const results = await Promise.all(
    intent.targets.map(async (model, index) => {
      const selection = intent.selectionFor(model, index);
      const clause = clauses[index];
      const unsupportedSelection =
        clause && !/\b(?:both|each)\b/i.test(intent.latest)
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
      const products = pinned
        ? [pinned]
        : await searchOgabasseyPhoneListings(model, selection, input.search);
      if (!products)
        return {
          line: `I couldn’t check the catalog for ${model} right now.`,
          catalogUnavailable: true,
          products: [],
        };
      const exactMatches = products.filter((candidate) => {
        const mentions = matchOgabasseyPhoneModels(candidate.name);
        return (
          (candidate.slug || UUID_PATTERN.test(candidate.id)) &&
          mentions.length > 0 &&
          mentions.every(({ model: listed }) =>
            matchesPhoneModel(listed, model)
          ) &&
          !/\b(?:parts?|repairs?|accessor\w*)\b/i.test(
            candidate.category ?? ''
          ) &&
          !ACCESSORY_SIGNAL.test(candidate.name) &&
          !isOgabasseyPhonePart(candidate.name, mentions[0].end)
        );
      });
      const matchingListings = exactMatches.flatMap((candidate) => {
        const score = scorePhoneListing(candidate.name, selection);
        return score === null ? [] : [{ candidate, score }];
      });
      const bestScore = Math.max(
        0,
        ...matchingListings.map(({ score }) => score)
      );
      const matches = matchingListings
        .filter(({ score }) => score === bestScore)
        .map(({ candidate }) => candidate);
      if (!matches.length && exactMatches.length) {
        return {
          line: `I couldn’t verify that configuration for ${model}.`,
          products: [],
        };
      }
      const [preferred] = matches;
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
      const inspection = await inspectPhoneOptions({
        preferred,
        tied: matches,
        checkTies:
          !unsupportedSelection &&
          Boolean(
            limit ||
              selection.storage.length ||
              selection.colors.length ||
              selection.conditions.length
          ),
        alternatives: unsupportedSelection
          ? []
          : matchingListings
              .filter(({ score }) => score < bestScore)
              .sort((left, right) => right.score - left.score)
              .map(({ candidate }) => candidate),
        inspect: inspectListing,
      });
      if (inspection.status === 'ambiguous') {
        return {
          line: `I found several listings for ${model}. Which edition, storage, condition, or color are you looking for?`,
          productName: preferred.name,
          spec: await research(preferred),
          products: [],
        };
      }
      const listing = inspection.value;
      const { candidate: product, facts, inventory } = listing;
      const spec = await research(product);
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
        products:
          facts?.min === undefined
            ? []
            : [
                {
                  ...product,
                  price: facts.min,
                  // PDP-backed phone cards only represent eligible options.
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
  const collector = createChatPresentationEventCollector();
  const cards = results.flatMap(({ products }) => products);
  collector.capture('searchProducts', {
    products: [...new Map(cards.map((card) => [card.id, card])).values()],
  });
  const lines = results.map(({ line }) => line);
  const [first, second] = results;
  const firstAvailable = first?.facts?.min !== undefined;
  const secondAvailable = second?.facts?.min !== undefined;
  if (
    !input.plannedIntent &&
    qualitativeComparison &&
    firstAvailable === secondAvailable
  )
    return null;
  const comparingStorage =
    input.plannedIntent?.compareStorage ??
    (/\b(?:which|compare|more|most|larger)\b/i.test(intent.latest) &&
      /\bstorage\b/i.test(intent.latest));
  const featureChoice =
    input.plannedIntent?.qualitative && first?.spec && second?.spec
      ? await input.recommend?.([first.spec, second.spec]).catch(() => null)
      : null;
  lines.push(
    ...describePhoneComparison({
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
    })
  );
  if (topic) {
    for (const result of results) {
      if (result.spec) {
        lines.push(
          `${result.spec.productName} — ${result.spec.summary}\nSource: ${result.spec.source}`
        );
      } else if (result.productName) {
        lines.push(`I couldn’t verify ${topic} for ${result.productName}.`);
      }
    }
  } else if (second && collector.getEvents().length) {
    lines.push(
      'What matters most to you: camera, battery, gaming, or the lowest price?'
    );
  }
  return {
    events: collector.getEvents(),
    text: lines.join('\n\n'),
    catalogChecked: results.some((result) => !result.catalogUnavailable),
  };
}
