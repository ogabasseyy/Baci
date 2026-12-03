import type { ChatProductResult } from '@/ai/chat-product-result';
import type { EkaetteProductSpecResult } from '@/ai/ekaette-product-research';
import type { ChatwootProductCard } from '@/lib/chatwoot/product-card-projection';
import { createChatPresentationEventCollector } from './create-chat-presentation-event-collector';
import { analyzeFastCatalogBudget } from './fast-catalog-budget';
import { ACCESSORY_SIGNAL } from './fast-catalog-language';
import type { FastCatalogReply } from './fast-catalog-reply';
import { summarizePhoneFacts } from './ogabassey-phone-facts';
import { namedPhones, resolvePhoneIntent } from './ogabassey-phone-intent';
import { parsePhoneOptions } from './ogabassey-phone-options';

export type PhoneSpecTopic = EkaetteProductSpecResult['topic'];

function specTopic(text: string): PhoneSpecTopic | undefined {
  if (
    /\b(?:camera|photography|better photos|for photos|video recording|selfie)\b/i.test(
      text
    )
  )
    return 'camera specifications';
  if (/\b(?:battery|battery life)\b/i.test(text))
    return 'battery and charging specifications';
  if (/\b(?:gaming|performance|processor|chipset|ram|memory)\b/i.test(text))
    return 'processor and memory specifications';
  if (/\b(?:display|screen|refresh rate)\b/i.test(text))
    return 'display specifications';
  if (/\b(?:e.?sim|dual.sim|physical sim)\b/i.test(text))
    return 'SIM and eSIM support';
  if (/\b(?:waterproof|water.resistan\w*)\b/i.test(text))
    return 'water resistance rating';
  if (/\b(?:features|specifications|specs|5g|4g)\b/i.test(text))
    return 'key technical specifications';
}

type Messages = Parameters<typeof resolvePhoneIntent>[0];

export async function answerPhoneShopping(input: {
  messages: Messages;
  currency: string;
  search: (model: string) => Promise<ChatProductResult[]>;
  inspect: (slug: string) => Promise<ChatwootProductCard | null>;
  research?: (
    product: ChatProductResult,
    topic: PhoneSpecTopic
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
  const money = new Intl.NumberFormat('en-NG', {
    style: 'currency',
    currency: input.currency,
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  });
  const topic = specTopic(intent.latest);
  const results = await Promise.all(
    intent.targets.map(async (model) => {
      const selection = intent.selectionFor(model);
      const products = await input.search(model);
      const exactMatches = products.filter((candidate) => {
        const names = namedPhones(candidate.name);
        return (
          candidate.slug &&
          names.length === 1 &&
          names[0] === model &&
          /\b(?:smartphones?|phones?|mobiles?)\b/i.test(
            candidate.category ?? ''
          ) &&
          !ACCESSORY_SIGNAL.test(candidate.name)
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
      const [product] = matches;
      if (!product?.slug) {
        return {
          line: `I couldn’t confirm a listing for ${model} in our catalog.`,
          products: [],
        };
      }
      if (matches.length > 1) {
        return {
          line: `I found several listings for ${model}. Please specify the storage, condition, or color so I can identify the right one.`,
          productName: product.name,
          spec: topic ? await input.research?.(product, topic) : undefined,
          products: [],
        };
      }
      const [card, spec] = await Promise.all([
        intent.unsupportedSelection ? null : input.inspect(product.slug),
        topic ? input.research?.(product, topic) : undefined,
      ]);
      const facts = card
        ? summarizePhoneFacts(card, selection, budget.price, money)
        : null;
      return {
        facts,
        spec,
        line:
          facts?.line ??
          `${product.name} is listed. I couldn’t verify its current price and stock. Open the product to check its options.`,
        productName: product.name,
        products:
          facts?.min === undefined
            ? []
            : [
                {
                  ...product,
                  price: facts.min,
                  stock:
                    product.stock === 0 && product.manage_stock
                      ? null
                      : product.stock,
                },
              ],
      };
    })
  );
  const collector = createChatPresentationEventCollector();
  collector.capture('searchProducts', {
    products: results.flatMap(({ products }) => products),
  });
  const lines = results.map(({ line }) => line);
  const [first, second] = results;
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
    first?.facts?.min !== undefined &&
    second?.facts?.min !== undefined
  ) {
    const difference = first.facts.min - second.facts.min;
    if (difference) {
      const cheaper = difference < 0 ? first : second;
      lines.push(
        `For a lower upfront cost, ${cheaper.products[0].name} has the lower starting price by ${money.format(Math.abs(difference))}. Check that storage and condition suit you before choosing.`
      );
    } else {
      lines.push(
        'Both start at the same price. Compare the available storage and condition before choosing.'
      );
    }
  } else if (
    second &&
    (first.facts?.min !== undefined || second.facts?.min !== undefined)
  ) {
    const available = first.facts?.min !== undefined ? first : second;
    lines.push(
      `If you’re buying now, ${available.products[0].name} is the option I could confirm for your request.`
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
    catalogChecked: true,
  };
}
