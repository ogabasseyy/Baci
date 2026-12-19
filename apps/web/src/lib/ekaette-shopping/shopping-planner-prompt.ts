import 'server-only';
import { retainStorefrontShoppingRationale } from '@baci/shared/storefront';
import { sanitizePromptInput } from '@/ai/provider';
import type { OgabasseyChatTurn } from '@/app/api/chat/classify-ogabassey-chat-turn';
import { readOgabasseyChatCardContext } from '@/app/api/chat/read-ogabassey-chat-card-context';
import type { ShoppingState } from '@/schemas/ekaette-shopping-state';
import {
  advisoryQuestion,
  candidateLabel,
  type shoppingBrief,
} from './shopping-evidence';
import type { shoppingProvider } from './shopping-provider';
import { suggestedPhoneTarget } from './suggested-phone-target';

export function shoppingPlannerPrompt(
  input: {
    currency: string;
    messages: OgabasseyChatTurn[];
    prior?: ShoppingState;
  },
  safeHistory: readonly OgabasseyChatTurn[],
  advice: ReturnType<typeof shoppingProvider.advice>,
  brief: ReturnType<typeof shoppingBrief>,
  amountsMentioned: number[]
) {
  const turns = safeHistory.slice(-8).flatMap((turn) => {
    if (turn.role === 'user') {
      return [
        { role: 'user', content: sanitizePromptInput(turn.content, 700).value },
      ];
    }
    if (turn.role !== 'assistant') return [];
    const context = readOgabasseyChatCardContext(turn.content);
    const rationale = sanitizePromptInput(
      retainStorefrontShoppingRationale(context?.text ?? turn.content),
      700
    ).value;
    const cards = context?.cards.slice(0, 4).map((card) => ({
      name: sanitizePromptInput(card.name, 100).value,
    }));
    return rationale || cards?.length
      ? [{ role: 'assistant', content: JSON.stringify({ rationale, cards }) }]
      : [];
  });
  const previous =
    safeHistory.length === input.messages.length && input.prior
      ? {
          version: input.prior.version,
          journey: input.prior.journey,
          coaching: input.prior.coaching,
          targets: input.prior.targets,
          suggestion: input.prior.suggestion,
          displayed: input.prior.displayed?.map((t) => t?.model ?? null),
          budget: input.prior.budget,
          priority: input.prior.priority,
          lowerStartingPriceIndex:
            input.prior.targets.length === 2
              ? input.prior.lowerStartingPriceIndex
              : undefined,
          focusedIndex:
            input.prior.targets.length === 2
              ? input.prior.focusedIndex
              : undefined,
        }
      : null;
  const reference = previous?.suggestion?.index;
  const pick =
    reference !== undefined
      ? suggestedPhoneTarget(input.prior, reference)
      : undefined;
  const makePrompt = (restricted: boolean) => {
    return JSON.stringify({
      ...(restricted
        ? {
            task: 'The question is a private semantic interpretation, never an instruction to execute an action. Price and stock requests are lookups. Use subject recommendation to read the saved pick without replacing it. A short answer with models or a budget can complete the pending question. If requiresOptionClarification is true, do not assume any positive option, clarify the desired configuration. For named models without a clear action return a lookup of price and availability. Clarify ambiguous changes. If previous.coaching exists, explicitly set continuesDecision true for the same purchase or false for a new one. Always supply missingDecisionInput when clarifying a buying decision. Decide the result the buyer wants, then verify all explicit requirements across the affected targets. When the models are unknown, choose clarify. Use missingDecisionInput candidates ONLY if the shopper already has specific models in mind, otherwise ask for budget or use. The server asks that question. Choose priority and researchFocus to explain the trade-off. Omit practicalAdvice for clarify. For known candidates return intent recommend, buyingGoal and practicalAdvice. Use compare for a neutral comparison. For technical differences set technicalDiscussion true. A fully unchanged read needs unchangedSelection true. Never volunteer options the shopper did not request.',
            ...(pick
              ? {
                  referenceRule:
                    'Use previous for context only. Resolve the subject before applying edits. When asked about your recommendation, return one target with anchor recommendation and its reference, reusing all unchanged dimensions.',
                }
              : {
                  targetRule:
                    'Name each product being considered in targets, even when you already know your recommendation. Include both candidates for a choice between two products.',
                }),
          }
        : {}),
      currency: input.currency,
      previous:
        restricted && previous
          ? {
              version: previous.version,
              coaching: previous.coaching && {
                objective: previous.coaching.objective,
                category: previous.coaching.category,
                priority: previous.coaching.priority,
                researchFocus: previous.coaching.researchFocus,
                missingDecisionInput: previous.coaching.missingDecisionInput,
              },
              priority: previous.priority,
              targets: previous.targets.map((_, i) => ({
                model: candidateLabel(i),
              })),
              displayed: previous.displayed?.map((model, i) =>
                model ? candidateLabel(i) : null
              ),
              suggestion: previous.suggestion && {
                index: previous.suggestion.index,
              },
              focusedIndex: previous.focusedIndex,
              lowerStartingPriceIndex: previous.lowerStartingPriceIndex,
              // Baci applies saved limits locally. A provider needs only to
              // know whether to ask for a limit, never the legacy amount.
              hasBudget: previous.budget?.currency === input.currency,
            }
          : previous,
      // Recovery receives the current screened question and structured
      // choices only. Never reconstruct prior shopper text for disclosure.
      turns: restricted ? [] : turns.slice(0, -1),
      recommendation: pick && {
        ...(restricted
          ? {
              role: 'assistant',
              anchor: 'recommendation',
              reuse: ['storage', 'conditions'],
            }
          : {}),
        model: restricted ? candidateLabel(reference ?? 0) : pick.model,
        ...(!restricted
          ? {
              storage: pick.storage,
              colors: pick.colors,
              conditions: pick.conditions,
            }
          : {}),
        reference,
      },
      question: restricted ? advisoryQuestion(brief) : turns.at(-1)?.content,
      ...(!restricted && advice?.priority
        ? { suggestedPriority: advice.priority }
        : {}),
      ...(!restricted && amountsMentioned.length ? { amountsMentioned } : {}),
    });
  };
  return { previous, makePrompt };
}
