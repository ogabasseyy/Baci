import type { ModelMessage, StopCondition, ToolSet } from 'ai';
import {
  type ChainTextResult,
  generateTextWithChain,
} from '@/ai/generate-text-with-chain';
import { getTextProviderChain } from '@/ai/text-provider-chain';
import { buildAgenticSystemPrompt } from '@/config/agentic-chat-system-prompt';
import { buildStorefrontDisplayData } from '@/lib/agentic/storefront-display-data';
import type { CurrencyConfig } from '@/lib/currency';
import type { StorefrontAgentUiEvent } from '@/schemas/storefront-agent-ui-contract';
import {
  type CreateAiSdkAgenticChatToolsOptions,
  createAiSdkAgenticChatTools,
} from './chat-tool-runtime';
import { createChatPresentationEventCollector } from './create-chat-presentation-event-collector';

const GEMINI_PROVIDER_PREFIX = 'google:';
const MAX_AGENTIC_CHAT_STEPS = 5;
/**
 * One provider attempt's budget inside the chain. The chat route holds back
 * this much from the first-choice stages so the fallback keeps one full
 * attempt even when the first stage burns its budget.
 */
export const GEMINI_PROVIDER_TIMEOUT_MS = 25_000;
function buildTextOnlyFallbackSystemPrompt(merchantName: string): string {
  return (
    `${buildStorefrontDisplayData(merchantName)} ` +
    'Keep replies brief, helpful, and honest. ' +
    'You do not have access to live inventory, current prices, checkout actions, orders, or payment status in this recovery mode. ' +
    'Never claim that you searched stock, added an item, generated a bank account, confirmed payment, or cancelled an order. ' +
    'For current availability, pricing, checkout, or payments, direct the customer to the storefront or WhatsApp support.'
  );
}
const PRESENTATION_ONLY_FALLBACK_TEXT =
  'I found these live catalog options for you.';

interface AgenticChatProviderResult extends ChainTextResult {
  events?: StorefrontAgentUiEvent[];
}

/**
 * Runs the native-tool Gemini fallback for customer chat.
 *
 * Gemini owns the tool-capable fallback because Cerebras/Groq still need a
 * provider-specific agentic smoke test before a commerce side effect is
 * allowed to cross that boundary. If both Gemini pools fail before any
 * side-effecting tool runs, configured reliable providers get a final,
 * explicitly toolless recovery attempt for general conversation. This keeps
 * commerce actions fail-safe while avoiding a static response whenever the
 * Gemini quota is exhausted.
 */
export async function runChatProviderChain({
  catalogTenant,
  category,
  wifiOnly,
  limit,
  models,
  selection,
  abortSignal,
  agenticCheckoutEnabled,
  cartCardsEnabled = true,
  currency,
  merchantName,
  messages,
  sessionId,
  timeoutMs,
}: {
  category?: CreateAiSdkAgenticChatToolsOptions['category'];
  wifiOnly?: boolean;
  catalogTenant?: { merchantId: string };
  models?: string[];
  selection?: CreateAiSdkAgenticChatToolsOptions['selection'];
  limit?: CreateAiSdkAgenticChatToolsOptions['limit'];
  abortSignal: AbortSignal;
  agenticCheckoutEnabled: boolean;
  cartCardsEnabled?: boolean;
  currency: CurrencyConfig;
  merchantName: string;
  messages: ModelMessage[];
  sessionId: string;
  timeoutMs: number;
}): Promise<AgenticChatProviderResult> {
  let sideEffectExecuted = false;
  let activeProviderName: string | null = null;
  let presentationProviderName: string | null = null;
  let presentationCollector = createChatPresentationEventCollector();
  let recovery: {
    events: StorefrontAgentUiEvent[];
    providerName: string;
  } | null = null;
  const createToolsForAttempt = (providerName: string) => {
    const collector = createChatPresentationEventCollector();
    presentationCollector = collector;
    presentationProviderName = providerName;
    const tools = createAiSdkAgenticChatTools(sessionId, {
      catalogTenant,
      category,
      wifiOnly,
      abortSignal,
      limit,
      models,
      selection,
      agenticCheckoutEnabled,
      onSideEffect: () => {
        sideEffectExecuted = true;
      },
      onToolResult: (toolName, toolResult, context) => {
        collector.capture(toolName, toolResult, context);
      },
    });
    if (cartCardsEnabled) return tools;
    const { addToCart: _addToCart, ...catalogTools } = tools;
    return catalogTools;
  };

  const providerChain = getTextProviderChain();
  const geminiChain = providerChain.filter((provider) =>
    provider.name.startsWith(GEMINI_PROVIDER_PREFIX)
  );
  const toollessFallbackChain = providerChain.filter(
    (provider) =>
      !provider.name.startsWith(GEMINI_PROVIDER_PREFIX) &&
      !provider.opportunistic
  );
  const deadline = Date.now() + timeoutMs;
  const remainingTimeoutMs = () => Math.max(0, deadline - Date.now());
  const onProviderError = (providerName: string, error: unknown) => {
    // Snapshot only the just-finished attempt. A subsequent empty collector
    // or a late callback cannot erase or append to this recovery snapshot.
    if (providerName === presentationProviderName) {
      const events = presentationCollector.getEvents();
      if (events.length) recovery = { events, providerName };
    }
    const errorName =
      error instanceof Error ? error.name.slice(0, 80) : 'UnknownError';
    console.warn(
      'agentic_chat_provider',
      JSON.stringify({
        errorName,
        event: 'provider_error',
        provider: providerName,
        surface: 'agentic_chat',
      })
    );
  };
  const onProviderAttempt = (providerName: string) => {
    activeProviderName = providerName;
  };
  const withPresentationEvents = (
    providerResult: ChainTextResult
  ): AgenticChatProviderResult => {
    const events = presentationCollector.getEvents();
    return events.length > 0 ? { ...providerResult, events } : providerResult;
  };
  const getPresentationOnlyResult = (): AgenticChatProviderResult | null => {
    const events = recovery?.events ?? [];
    if (events.length === 0 || sideEffectExecuted) return null;

    return {
      events,
      providerName:
        recovery?.providerName ?? activeProviderName ?? 'agentic:tool-result',
      text: `${PRESENTATION_ONLY_FALLBACK_TEXT}\n${events
        .flatMap((event) => event.products.map((product) => product.name))
        .join('\n')}`,
    };
  };

  let result: ChainTextResult | undefined;
  let geminiError: unknown;
  try {
    result = await generateTextWithChain({
      abortSignal,
      chain: geminiChain,
      messages,
      onProviderError,
      onProviderAttempt,
      overallTimeoutMs: remainingTimeoutMs(),
      perProviderTimeoutMs: GEMINI_PROVIDER_TIMEOUT_MS,
      shouldStopWalk: () => sideEffectExecuted,
      stopWhen: (({ steps }) =>
        sideEffectExecuted ||
        steps.length >=
          MAX_AGENTIC_CHAT_STEPS) satisfies StopCondition<ToolSet>,
      system: buildAgenticSystemPrompt(merchantName, {
        checkoutEnabled: agenticCheckoutEnabled,
        cartCardsEnabled,
        currency,
      }),
      createToolsForAttempt,
    });
  } catch (error) {
    geminiError = error;
  }

  if (result) {
    console.info(
      'agentic_chat_provider',
      JSON.stringify({
        event: 'provider_success',
        provider: result.providerName,
        surface: 'agentic_chat',
      })
    );
    return withPresentationEvents(result);
  }

  // Never replay a commerce action on a provider that has not passed the
  // agentic-tool smoke test. The route's static fallback remains the safe
  // response when a side effect already happened and the tool-capable model
  // could not produce its final text.
  if (sideEffectExecuted) {
    throw geminiError ?? new Error('Gemini chat provider chain failed');
  }

  const presentationOnlyResult = getPresentationOnlyResult();
  if (presentationOnlyResult) return presentationOnlyResult;

  if (toollessFallbackChain.length === 0) {
    throw geminiError ?? new Error('Gemini chat provider chain failed');
  }

  const fallbackTimeoutMs = remainingTimeoutMs();
  if (fallbackTimeoutMs <= 0) {
    throw geminiError ?? new Error('Gemini chat provider chain failed');
  }

  try {
    const fallbackResult = await generateTextWithChain({
      abortSignal,
      chain: toollessFallbackChain,
      messages,
      onProviderError,
      onProviderAttempt,
      overallTimeoutMs: fallbackTimeoutMs,
      perProviderTimeoutMs: GEMINI_PROVIDER_TIMEOUT_MS,
      system: buildTextOnlyFallbackSystemPrompt(merchantName),
    });

    console.info(
      'agentic_chat_provider',
      JSON.stringify({
        event: 'provider_success',
        provider: fallbackResult.providerName,
        surface: 'agentic_chat',
      })
    );
    return fallbackResult;
  } catch (fallbackError) {
    const presentationOnlyResult = getPresentationOnlyResult();
    if (presentationOnlyResult) return presentationOnlyResult;

    // Preserve the original Gemini-chain error when the recovery chain is
    // unavailable; it contains the actionable quota/configuration reason and
    // avoids widening the route's logged provider-error surface.
    if (geminiError) {
      throw geminiError;
    }
    throw fallbackError;
  }
}
