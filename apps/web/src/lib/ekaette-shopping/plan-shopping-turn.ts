import { jsonSchema } from 'ai';
import { shoppingBrief } from './shopping-evidence';
import 'server-only';
import { generateObjectWithChain } from '@/ai/generate-object-with-chain';
import { sanitizePromptInput } from '@/ai/provider';
import { selectAttemptableProviders } from '@/ai/select-attemptable-providers';
import type { OgabasseyChatTurn } from '@/app/api/chat/classify-ogabassey-chat-turn';
import { logger } from '@/lib/logger';
import { proposedActionSchema as shoppingPlanSchema } from '@/schemas/ekaette-proposed-action';
import { seasonalActionSchema as seasonalShoppingPlanSchema } from '@/schemas/ekaette-seasonal-action';
import type { ShoppingState } from '@/schemas/ekaette-shopping-state';
import { asShoppingOperation } from './as-shopping-operation';
import { bindRecoveryDecision } from './bind-recovery-decision';

import { readShoppingAmounts } from './read-shopping-amounts';
import { santaLetterBrief } from './santa-letter-brief';
import { missingFeature } from './shopping-advice';
import {
  shoppingFlash,
  shoppingGoogle,
  shoppingModels,
  shoppingStandby,
} from './shopping-model-chain';
import { shoppingModelOptions } from './shopping-model-options';
import { shoppingPlannerContract } from './shopping-planner-contract';
import { shoppingPlannerPrompt } from './shopping-planner-prompt';
import { shoppingProvider } from './shopping-provider';
import { shoppingTurnContext } from './shopping-turn-context';

const {
  restrictedProvider,
  recoverySchema,
  recoverySystem,
  shoppingSystem,
  seasonalSystem,
} = shoppingPlannerContract;

export async function planShoppingTurn(input: {
  santaPhase?: 'coming' | 'wishes';
  currency: string;
  messages: OgabasseyChatTurn[];
  admissionMessages?: OgabasseyChatTurn[];
  prior?: ShoppingState;
  timeoutMs: number;
  signal?: AbortSignal;
}) {
  if (input.timeoutMs <= 0 || input.signal?.aborted) return null;
  const safeHistory = input.admissionMessages
    ? input.messages
    : shoppingTurnContext(input.messages).messages;
  const current = safeHistory.at(-1);
  if (
    current?.role === 'user' &&
    sanitizePromptInput(current.content, 700).metadata.wasTruncated
  )
    return {
      intent: 'clarify' as const,
      priority: null,
      targets: [],
      budget: null,
    };
  const advice = shoppingProvider.advice();
  const providers = selectAttemptableProviders(
    shoppingModels(
      input.admissionMessages ?? input.messages,
      safeHistory.length === input.messages.length ? input.prior : undefined
    )
  ).filter(
    (provider) =>
      (!input.santaPhase && !missingFeature(advice)) ||
      !restrictedProvider(provider.name)
  );
  if (!providers.length) return null;
  const publicRecovery = providers.some(
    (p) => p.name.startsWith('qwen:') || p.name.startsWith('google:')
  );
  // Public recovery can use unused time after cold credential probes. Never
  // extend the route or take time reserved for checking the actual catalogue.
  const budgetMs =
    publicRecovery && providers.length > 1
      ? input.timeoutMs
      : Math.min(4800, input.timeoutMs);
  const deadline = Date.now() + budgetMs;
  const amountsMentioned = [
    ...readShoppingAmounts(safeHistory.at(-1)?.content ?? '', input.currency),
  ];
  const text = current?.content ?? '';

  const instructions = input.santaPhase
    ? seasonalSystem + santaLetterBrief(input.santaPhase)
    : shoppingSystem;

  const brief = shoppingBrief(text, input.currency, advice, input.prior);
  if (brief.requiresShortlist && !input.santaPhase)
    return {
      intent: 'clarify' as const,
      priority: null,
      targets: [],
      budget: null,
      missingDecisionInput: 'candidates' as const,
    };
  const { previous, makePrompt } = shoppingPlannerPrompt(
    input,
    safeHistory,
    advice,
    brief,
    amountsMentioned
  );
  const flashProvider = `google:${shoppingFlash}`;
  // Reserve two seconds for Flash-Lite in the 4.8s single-provider budget.
  const flashAttemptMs = 2800;
  let overloaded: string | undefined;
  const schema = input.santaPhase
    ? seasonalShoppingPlanSchema
    : shoppingPlanSchema;
  const generate = (system: string, timeoutMs: number, chain = providers) => {
    const primarySystem = amountsMentioned.length
      ? system +
        (input.santaPhase
          ? '\nOnly for ordinary shopping, apply this guidance. A Christmas wish can mention an amount without requesting a lookup.'
          : '') +
        '\nThe shopper mentioned a monetary amount. Determine its role from context. If the shopper sets a spending limit, include the numeric budget. Preserve the requested action (lookup, compare or recommend) and the relevant selections. A price quote is not necessarily a spending limit.  Ask for clarification if unsure.'
      : system;
    return generateObjectWithChain({
      chain,
      onProviderError(name, error) {
        if (
          name === flashProvider &&
          typeof error === 'object' &&
          error &&
          (('statusCode' in error &&
            (error.statusCode === 503 || error.statusCode === 404)) ||
            ('name' in error && error.name === 'TimeoutError'))
        )
          overloaded = name;
      },
      schema,
      validate: (_decision, raw, name) =>
        restrictedProvider(name) && !recoverySchema.safeParse(raw).success
          ? 'unsupported shopping operation'
          : null,
      schemaForProvider: (name) =>
        publicRecovery && name.startsWith('google:')
          ? // Zod types all supported dialects together. The SDK takes draft 7.
            jsonSchema(
              recoverySchema.toJSONSchema({
                io: 'input',
                target: 'draft-7',
              }) as Parameters<typeof jsonSchema>[0]
            )
          : undefined,
      system: primarySystem,
      prompt: makePrompt(publicRecovery),
      ...(publicRecovery
        ? {
            systemForProvider: (name: string) =>
              restrictedProvider(name) ? recoverySystem : primarySystem,
            promptForProvider: (name: string) =>
              makePrompt(restrictedProvider(name)),
          }
        : {}),
      overallTimeoutMs: timeoutMs,
      // Partition the actual admitted chain. Even consecutive timeouts
      // leave a slice for the last recovery model, with dispatch overhead.
      // A fast refusal frees time for the final attempt.
      shareRemainingTimeWithLastProvider:
        publicRecovery &&
        chain.length > 1 &&
        chain.at(-1)?.name !== flashProvider,
      perProviderTimeoutMs:
        chain.length === 1
          ? chain[0].name === flashProvider
            ? Math.min(timeoutMs, flashAttemptMs)
            : timeoutMs
          : publicRecovery
            ? Math.max(1, Math.floor(timeoutMs / chain.length) - 50)
            : Math.min(timeoutMs, 2500),
      abortSignal: input.signal,
      providerOptions: shoppingModelOptions(),
      maxOutputTokens: 500,
    }).then((result) => {
      if (!restrictedProvider(result.providerName)) return result;
      const proposal = recoverySchema.safeParse(result.object);
      if (!proposal.success)
        throw new Error('Invalid shopping recovery decision');
      return {
        ...result,
        object: bindRecoveryDecision(
          proposal.data,
          brief,
          previous ? input.prior : undefined
        ),
      };
    });
  };

  try {
    const { object: proposed, providerName } = await generate(
      instructions,
      budgetMs
    ).catch((error) => {
      // Spend only the remaining recovery time on Baci's Flash-Lite standby.
      // Do not repeat an overloaded model, retry quota or replay Sol.
      const remaining = deadline - Date.now();
      const fallback = providers.find((p) => p.name === overloaded);
      if (!fallback || remaining < 1200 || input.signal?.aborted) throw error;
      const respondingChain = [shoppingGoogle(shoppingStandby)];
      return generate(instructions, remaining, respondingChain);
    });
    const decision = proposed;
    if (restrictedProvider(providerName)) {
      logger.info({
        event: 'ekaette_shopping_recovery',
        message: 'Public shopping decision recovered',
        provider: providerName.split(':')[0],
      });
    }
    // An unverified configuration is a catalogue limitation, independent
    // of any missing input for a recommendation.
    if (
      decision.intent === 'clarify' &&
      decision.unverifiedRequirements &&
      !decision.missingDecisionInput
    )
      return asShoppingOperation(decision, input.prior);
    const object =
      (decision.intent === 'recommend' ||
        (decision.intent === 'clarify' &&
          (decision.budget ||
            decision.clearBudget ||
            (decision.continuesDecision && previous?.coaching) ||
            decision.priority ||
            decision.requirements ||
            decision.researchFocus))) &&
      !decision.targets.length &&
      !decision.buyingGoal?.explain
        ? {
            ...decision,
            intent: 'clarify' as const,
            missingDecisionInput:
              decision.missingDecisionInput ??
              (decision.budget ||
              (decision.continuesDecision && previous?.budget)
                ? decision.priority ||
                  (decision.continuesDecision && previous?.coaching?.priority)
                  ? ('candidates' as const)
                  : ('priority' as const)
                : ('budget' as const)),
          }
        : decision;
    // One bounded consistency check. A single active item is already identified,
    // even when the shopper has not chosen its options yet.
    const left = deadline - Date.now();
    if (
      previous?.targets.length === 1 &&
      object.intent === 'clarify' &&
      !object.missingDecisionInput &&
      left >= 1000 &&
      !input.signal?.aborted
    ) {
      const review = await generate(
        instructions +
          '\nThe previous decision could not be applied. Exactly one product is active. Check the shopper’s requirements against its saved attributes and budget. When a requested value is absent or different, use lookup with anchor saved, reference 0 and only the requested edits. Keep clarify if uncertain.',
        Math.min(left, 2500)
      ).catch(() => null);
      if (review?.object.intent === 'lookup')
        return asShoppingOperation(review.object, input.prior);
    }
    return asShoppingOperation(object, input.prior);
  } catch {
    return null;
  }
}
