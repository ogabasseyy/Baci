import type { ChatProductResult } from '@/ai/chat-product-result';
import type { EkaetteProductSpecResult } from '@/ai/ekaette-product-research';
import type { ChatwootProductCard } from '@/lib/chatwoot/product-card-projection';
import { createChatPresentationEventCollector } from './create-chat-presentation-event-collector';
import { analyzeFastCatalogBudget } from './fast-catalog-budget';
import { ACCESSORY_SIGNAL } from './fast-catalog-language';
import type { FastCatalogReply } from './fast-catalog-reply';
import { getOgabasseyComparisonClause } from './get-ogabassey-comparison-clause';
import { getOgabasseyPhoneSpecTopic } from './get-ogabassey-phone-spec-topic';
import { hasUnsupportedPhoneSelection } from './has-unsupported-phone-selection';
import { matchOgabasseyPhoneModels } from './match-ogabassey-phone-models';
import { resolveConversationBudgetLimit } from './ogabassey-catalog-agent-budget';
import { summarizePhoneFacts } from './ogabassey-phone-facts';
import { resolvePhoneIntent } from './ogabassey-phone-intent';
import { parsePhoneOptions } from './ogabassey-phone-options';

const REPLACEMENT_PART =
  /\b(?:replacement\s+(?:screen|display|battery|housing|glass)|(?:lcd|oled|amoled|touch)\s+(?:screen|display)|(?:screen|display)\s+assembly|digitizer|back\s+glass|(?:screen|battery|housing)\s+(?:assembly\s+)?(?:for|compatible\s+with))\b/i;
const PART_AFTER_MODEL = /^[\s:–—-]+(?:screen|battery|housing)\b/i;

type Messages = Parameters<typeof resolvePhoneIntent>[0];

export async function answerPhoneShopping(input: {
  messages: Messages;
  currency: string;
  search: (model: string) => Promise<ChatProductResult[]>;
  inspect: (
    slug: string
  ) => Promise<ChatwootProductCard | 'unsupported_condition_offers' | null>;
  research?: (
    product: ChatProductResult,
    topic: EkaetteProductSpecResult['topic']
  ) => Promise<EkaetteProductSpecResult | null>;
}): Promise<FastCatalogReply | null> {
  const intent = resolvePhoneIntent(input.messages);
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
  const budgetLimit =
    budget.price ??
    resolveConversationBudgetLimit(input.messages, input.currency, 'phone');
  const { topic } = intent;
  const qualitativeComparison =
    topic &&
    intent.targets.length === 2 &&
    /\b(?:best|better|stronger|longer|faster|superior)\b/i.test(intent.latest);
  if (qualitativeComparison && !budgetLimit) return null;
  const named = matchOgabasseyPhoneModels(intent.latest);
  const clauses =
    named.length === 2 && intent.targets.length === 2
      ? intent.targets.map((_, index) =>
          getOgabasseyComparisonClause(intent.latest, named, index)
        )
      : [];
  const clauseBudgets = clauses.map((clause) =>
    analyzeFastCatalogBudget(clause, input.currency)
  );
  const distinctBudgets =
    clauseBudgets.length === 2 &&
    clauseBudgets.every(({ hasBudget }) => hasBudget);
  if (distinctBudgets && clauseBudgets.some(({ price }) => !price)) return null;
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
          : intent.unsupportedSelection;
      const limit = distinctBudgets ? clauseBudgets[index].price : budgetLimit;
      const family = model.startsWith('iphone se ') ? 'iphone se' : model;
      const products = await input.search(family).catch(() => null);
      if (!products)
        return {
          line: `I couldn’t check the catalog for ${model} right now.`,
          catalogUnavailable: true,
          products: [],
        };
      const exactMatches = products.filter((candidate) => {
        const mentions = matchOgabasseyPhoneModels(candidate.name);
        return (
          candidate.slug &&
          mentions.length > 0 &&
          mentions.every(
            (mention) =>
              mention.model === model ||
              (model === 'iphone se' && mention.model.startsWith('iphone se '))
          ) &&
          !/\b(?:parts?|repairs?|accessor\w*)\b/i.test(
            candidate.category ?? ''
          ) &&
          !ACCESSORY_SIGNAL.test(candidate.name) &&
          !REPLACEMENT_PART.test(candidate.name) &&
          !PART_AFTER_MODEL.test(candidate.name.slice(mentions[0].end))
        );
      });
      const qualifierKeys = ['storage', 'conditions', 'colors'] as const;
      const matchingListings = exactMatches.flatMap((candidate) => {
        const listing = parsePhoneOptions(candidate.name);
        let score = 0;
        for (const key of qualifierKeys) {
          const wanted: Array<string | number> = selection[key];
          const offered: Array<string | number> = listing[key];
          if (!wanted.length || !offered.length) continue;
          if (!offered.some((option) => wanted.includes(option))) return [];
          score++;
        }
        return [{ candidate, score }];
      });
      // Prefer listings that name the requested configuration. Listings with
      // no name-level qualifier can still be checked via their live variants.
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
      // More than one exact-model listing may carry a different condition or
      // edition. Let the shopper inspect the listings instead of guessing.
      const [preferred] = matches;
      if (!preferred?.slug) {
        return {
          line: `I couldn’t confirm a listing for ${model} in our catalog.`,
          products: [],
        };
      }
      if (matches.length > 1) {
        return {
          line: `I found several listings for ${model}. Please specify the storage, condition, or color so I can identify the right one.`,
          productName: preferred.name,
          spec: await research(preferred),
          products: [],
        };
      }
      const inspectListing = async (candidate: ChatProductResult) => {
        const card =
          candidate.slug && !unsupportedSelection
            ? await input.inspect(candidate.slug).catch(() => null)
            : null;
        return {
          candidate,
          unsupported: card === 'unsupported_condition_offers',
          facts:
            card && card !== 'unsupported_condition_offers'
              ? summarizePhoneFacts(card, selection, limit, money)
              : null,
        };
      };
      const specPromise = research(preferred);
      let listing = await inspectListing(preferred);
      if (listing.facts?.min === undefined && !unsupportedSelection) {
        // The best name match can be sold out while a generic listing has
        // the requested configuration among its live variants.
        const alternatives = matchingListings
          .filter(({ score }) => score < bestScore)
          .sort((a, b) => b.score - a.score);
        const inspected = await Promise.all(
          alternatives.map(({ candidate }) => inspectListing(candidate))
        );
        listing =
          inspected.find(({ facts }) => facts?.min !== undefined) ?? listing;
      }
      const { candidate: product, facts } = listing;
      const spec = await specPromise;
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
                  // The inspected listing is available, but we don't have a
                  // verified quantity if the search snapshot says zero.
                  stock:
                    product.manage_stock && product.stock === 0
                      ? null
                      : product.stock,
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
  if (qualitativeComparison && firstAvailable === secondAvailable) return null;
  const comparingStorage =
    /\b(?:which|compare|more|most|larger)\b/i.test(intent.latest) &&
    /\bstorage\b/i.test(intent.latest);
  if (comparingStorage && first && second) {
    const firstMax = first.facts?.storage.at(-1);
    const secondMax = second.facts?.storage.at(-1);
    if (firstMax && secondMax) {
      if (firstMax === secondMax) {
        lines.push(`Both have an available ${firstMax} GB storage option.`);
      } else {
        const greater = firstMax > secondMax ? first : second;
        lines.push(
          `${greater.productName} has the larger available storage option of ${Math.max(firstMax, secondMax)} GB.`
        );
      }
    }
  } else if (
    (!topic || /\b(?:price|cost|cheaper|how much)\b/i.test(intent.latest)) &&
    first?.facts?.min !== undefined &&
    second?.facts?.min !== undefined
  ) {
    const difference = first.facts.min - second.facts.min;
    if (difference) {
      const cheaper = difference < 0 ? first : second;
      const cheaperName =
        intent.targets[0] === intent.targets[1]
          ? cheaper.facts?.name
          : cheaper.productName;
      lines.push(
        `For a lower upfront cost, ${cheaperName} has the lower starting price by ${money.format(Math.abs(difference))}. Check that storage and condition suit you before choosing.`
      );
    } else {
      lines.push(
        'Both start at the same price. Compare the available storage and condition before choosing.'
      );
    }
  } else if (second && firstAvailable !== secondAvailable) {
    const available = firstAvailable ? first : second;
    lines.push(
      qualitativeComparison
        ? `I can confirm ${available.productName} fits your budget. I couldn’t verify which phone is better for that feature.`
        : `If you’re buying now, ${available.productName} is the option I could confirm for your request.`
    );
  }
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
