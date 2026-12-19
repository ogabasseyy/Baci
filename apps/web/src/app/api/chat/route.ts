import { merchantLookupSubject } from './get-phone-lookup-subject';
/**
 * Agentic Chat API Route
 *
 * POST /api/chat
 *
 * An AI-powered customer support agent that can:
 * - Search products and get details
 * - Generate virtual bank accounts for payment
 * - Check payment status
 * - Cancel unpaid, unfulfilled orders
 * - Provide upsell/cross-sell recommendations
 * - Add items to cart
 *
 * Security notes:
 * - CSRF: This endpoint is intentionally exempt from CSRF validation because
 *   it serves anonymous storefront customers (no auth cookies/session).
 *   Abuse is mitigated via IP-based rate limiting instead.
 * - Rate limiting: In-memory, see provider.ts for known limitations.
 */

import { headers } from 'next/headers';
import { checkRateLimit } from '@/ai/provider';
import { withChatTenantHeader } from '@/app/api/chat/chat-tenant';
import { negotiateChatAgentUiResponse } from '@/app/api/chat/negotiate-chat-agent-ui-response';
import { tryOgabasseyPreferredResponse } from '@/app/api/chat/ogabassey-preferred-response';
import { executeAgenticChatToolForOllama } from '@/app/api/chat/ollama-chat-tool-runtime';
import {
  bufferTextResponse,
  buildChatMessages,
  CUSTOMER_CHAT_TIMEOUT_MS,
  createClientClosedRequestResponse,
  createRouteDeadline,
  createStaticChatFallbackResponse,
  generateChatSessionId,
  getSafeChatBackendErrorMessage,
  isChatAbortError,
  withTimeout,
} from '@/app/api/chat/route-helpers';
import {
  GEMINI_PROVIDER_TIMEOUT_MS,
  runChatProviderChain,
} from '@/app/api/chat/run-chat-provider-chain';
import { runOllamaChat } from '@/app/api/chat/run-ollama-chat';
import {
  getAiChatModel,
  getAiChatProvider,
  getLlmChatModel,
  getLlmServerBearer,
  getLlmServerUrl,
  getOllamaBaseUrl,
  getOllamaBasicAuth,
} from '@/env';
import { resolveAgenticChatTenant } from '@/lib/agentic/agentic-chat-tenant';
import { getCurrencyConfig } from '@/lib/currency';
import { budgetClarification } from '@/lib/ekaette-shopping/decision-guidance';
import {
  privateAdvice,
  privateWorkerAbstained,
  privateWorkerUnavailable,
  withAdvice,
  withPrivateInterpretation,
} from '@/lib/ekaette-shopping/private-interpretation';
import { turnBoundary } from '@/lib/ekaette-shopping/public-shopping-scope';
import { turnReceipt } from '@/lib/ekaette-shopping/shopping-checkpoint';
import {
  advisoryQuestion,
  isCatalogueSelection,
  shoppingBrief,
} from '@/lib/ekaette-shopping/shopping-evidence';
import { createLlmChatResponse } from '@/lib/llm-chat';
import { sanitizeHtml } from '@/lib/sanitize';
import { agenticChatRequestSchema } from '@/schemas/agentic-chat-request';
import { storefrontAgentUiContract } from '@/schemas/storefront-agent-ui-contract';
import { catalogOnlyResponse } from './catalog-only-response';
import { isBusinessFactRequest } from './fast-catalog-language';
import {
  pendingMerchantLookup,
  recoverMerchantLookup,
} from './recover-merchant-lookup';

export const maxDuration = 120; // VPS-hosted Gemma can be slower on cold starts

export function POST(req: Request) {
  return withPrivateInterpretation(() => respondToTurn(req));
}
async function respondToTurn(req: Request) {
  try {
    const remainingRouteMs = createRouteDeadline(CUSTOMER_CHAT_TIMEOUT_MS);
    // Hold back one chain attempt for the Gemini fallback: without a
    // reserve, a hung first-choice stage burns the whole route budget and
    // the chain below runs with ~0ms, serving the static fallback without
    // ever attempting Gemini.
    const firstStageTimeoutMs = () =>
      Math.max(0, remainingRouteMs() - GEMINI_PROVIDER_TIMEOUT_MS);

    const headersList = await headers();
    const forwardedFor = headersList.get('x-forwarded-for');
    const realIp = headersList.get('x-real-ip');
    const clientIp = forwardedFor?.split(',')[0]?.trim() || realIp || 'unknown';

    const human = req.headers.get('x-baci-human-chat');
    const rateLimitKey = `${human === 'poll' ? 'chat-poll' : 'agentic-chat'}:${clientIp}`;
    const rateLimit = checkRateLimit(rateLimitKey, {
      requests: human === 'poll' ? 240 : 30,
      windowMs: 60 * 1000,
    });

    if (!rateLimit.allowed) {
      return new Response(
        JSON.stringify({
          error: 'Too many requests',
          message: 'Please wait a moment before sending another message.',
          resetIn: rateLimit.resetIn,
        }),
        { status: 429, headers: { 'Content-Type': 'application/json' } }
      );
    }

    let body: unknown;
    try {
      body = await req.json();
    } catch {
      return new Response(JSON.stringify({ error: 'Invalid JSON' }), {
        status: 400,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    if (human) {
      const { humanRequest } = await import('./human');
      return await humanRequest(req, body);
    }
    const validation = agenticChatRequestSchema.safeParse(body);
    if (!validation.success) {
      return new Response(
        JSON.stringify({
          error: 'Invalid input',
          details: validation.error.format(),
        }),
        { status: 400, headers: { 'Content-Type': 'application/json' } }
      );
    }

    const { messages, sessionId: providedSessionId } = validation.data;
    const sessionId = providedSessionId || generateChatSessionId(clientIp);

    // Resolve and attest the chat tenant before a provider can run.
    const cartCardsEnabled =
      req.headers.get(storefrontAgentUiContract.viewOnlyCartHeader) !== '1';
    const tenant = await withTimeout(
      resolveAgenticChatTenant(req),
      remainingRouteMs(),
      'Chat tenant lookup timed out'
    ).catch(() => null);
    const sanitizedMessages = messages.map((msg) => ({
      ...msg,
      content: msg.role === 'user' ? sanitizeHtml(msg.content) : msg.content,
    }));

    const chatProvider = getAiChatProvider();
    if (!tenant) {
      if (chatProvider === 'auto') {
        const answer = await catalogOnlyResponse(
          req,
          sanitizedMessages,
          remainingRouteMs
        );
        if (answer) return answer;
      }
      return new Response(
        JSON.stringify({ error: 'Chat is unavailable for this storefront' }),
        { status: 503, headers: { 'Content-Type': 'application/json' } }
      );
    }

    // Both a direct question and a verified correction use the same
    // provider projection. A receipt never restores the raw transcript.
    const recover = async (brief: ReturnType<typeof shoppingBrief>) => {
      const recoveryMessages = [
        {
          role: 'user' as const,
          content: JSON.stringify(advisoryQuestion(brief)),
        },
      ];
      let result: Awaited<ReturnType<typeof runChatProviderChain>> | null =
        null;
      try {
        result = await runChatProviderChain({
          messages: recoveryMessages,
          limit: brief.budget,
          models: brief.models,
          selection: Object.values(brief.options).some(
            (values) => values.length
          )
            ? brief.options
            : undefined,
          abortSignal: req.signal,
          agenticCheckoutEnabled: false,
          cartCardsEnabled: false,
          currency: getCurrencyConfig(undefined, tenant.currencyCode),
          merchantName: tenant.businessName,
          sessionId,
          timeoutMs: remainingRouteMs(),
        });
      } catch (error) {
        if (isChatAbortError(error, req.signal)) {
          throw error;
        }

        console.error(
          '[Agentic Chat] Cloud provider fallback failed; returning static response:',
          getSafeChatBackendErrorMessage(error)
        );
      }

      if (!result?.text.trim()) {
        return withChatTenantHeader(
          await negotiateChatAgentUiResponse(
            req,
            createStaticChatFallbackResponse(tenant.chatFallbackCopy)
          ),
          tenant.merchantSlug
        );
      }

      return withChatTenantHeader(
        await negotiateChatAgentUiResponse(
          req,
          new Response(result.text, {
            headers: { 'Content-Type': 'text/plain; charset=utf-8' },
          }),
          result.events
        ),
        tenant.merchantSlug
      );
    };
    const lookup = pendingMerchantLookup(tenant);
    const resumed = await lookup.resume(req, sanitizedMessages);
    if (resumed)
      return 'decision' in resumed ? await recover(resumed.decision) : resumed;
    const terminal = turnReceipt(tenant.merchantId, 'service');
    const previous = sanitizedMessages.at(-2);
    const current = sanitizedMessages.at(-1);
    const completed =
      current?.role === 'user' &&
      previous?.role === 'assistant' &&
      turnBoundary(sanitizedMessages) === 'workflow' &&
      (await terminal.verifies(
        req.headers.get('x-baci-shopping-state'),
        previous.content
      ));
    // A server-issued terminal notice ends this exchange. Every path,
    // including fallback and prefetch, starts from the same new turn.
    const exchange = completed ? [current] : sanitizedMessages;
    const boundary = turnBoundary(exchange);
    const privateOnly = boundary === 'private';
    const fastResponse = privateOnly
      ? null
      : await tryOgabasseyPreferredResponse(
          req,
          exchange,
          tenant,
          chatProvider,
          remainingRouteMs
        );
    if (fastResponse)
      return withChatTenantHeader(fastResponse, tenant.merchantSlug);
    const advice = await privateAdvice(tenant.merchantId, exchange, req.signal);
    if (advice?.action === 'handoff') {
      const handoff = new Response(
        'I’ll connect you with store support. Please keep private details out of chat.',
        {
          headers: {
            'Content-Type': 'text/plain; charset=utf-8',
            'Cache-Control': 'no-store',
            'x-baci-chat-fallback': 'handoff',
          },
        }
      );
      return withChatTenantHeader(
        await negotiateChatAgentUiResponse(req, handoff),
        tenant.merchantSlug
      );
    }
    // An outage must not switch a shopping request back to raw chat.
    const providerMessages = privateOnly ? [] : withAdvice(exchange, advice);
    // Construct this projection even on abstention and unknown categories.
    // A generic provider never inherits a primary provider's transcript.
    const latest = exchange.at(-1);
    const brief = shoppingBrief(
      latest?.role === 'user' &&
        boundary !== 'workflow' &&
        (!privateOnly || advice)
        ? latest.content
        : '',
      tenant.currencyCode,
      advice
    );
    const shouldTryLlm =
      !privateOnly && (chatProvider === 'auto' || chatProvider === 'llm');
    const shouldTryOllama =
      !privateOnly && (chatProvider === 'auto' || chatProvider === 'ollama');
    const llmServerUrl = shouldTryLlm ? getLlmServerUrl() : undefined;
    const triedLlmServer = Boolean(llmServerUrl);

    let primaryFailed = false;
    if (llmServerUrl) {
      // Resolve static config OUTSIDE the try so a misconfigured deployment
      // (blank LLM_CHAT_MODEL, env-validation bypass, etc.) surfaces as a 500
      // rather than getting silently logged as "LLM server request failed"
      // and quietly falling back to Gemini. env.ts superRefine guarantees
      // LLM_SERVER_BEARER is set whenever LLM_SERVER_URL is set; the `?? ''`
      // covers test environments where env validation is bypassed —
      // createLlmChatResponse will reject empty bearers loudly.
      const chatModel = getLlmChatModel();
      const bearer = getLlmServerBearer() ?? '';
      try {
        const llmResponse = await createLlmChatResponse({
          baseUrl: llmServerUrl,
          bearer,
          model: chatModel,
          messages: buildChatMessages(providerMessages, chatModel, {
            checkoutEnabled: tenant.agenticCheckoutEnabled,
            cartCardsEnabled,
            currency: getCurrencyConfig(undefined, tenant.currencyCode),
            merchantName: tenant.businessName,
            toolsEnabled: false,
          }),
          signal: req.signal,
          timeoutMs: firstStageTimeoutMs(),
        });
        const bufferedResponse = await bufferTextResponse(llmResponse);
        return withChatTenantHeader(
          await negotiateChatAgentUiResponse(req, bufferedResponse),
          tenant.merchantSlug
        );
      } catch (error) {
        if (isChatAbortError(error, req.signal)) {
          return withChatTenantHeader(
            createClientClosedRequestResponse(),
            tenant.merchantSlug
          );
        }

        primaryFailed = true;
        console.warn(
          '[Agentic Chat] LLM server request failed; falling back to Gemini:',
          getSafeChatBackendErrorMessage(error)
        );
      }
    }

    if (!triedLlmServer && shouldTryOllama) {
      const ollamaBaseUrl = getOllamaBaseUrl();
      if (ollamaBaseUrl) {
        const response = await runOllamaChat(req, providerMessages, {
          agenticCheckoutEnabled: tenant.agenticCheckoutEnabled,
          cartCardsEnabled,
          baseUrl: ollamaBaseUrl,
          model: getAiChatModel(),
          basicAuth: getOllamaBasicAuth(),
          currency: getCurrencyConfig(undefined, tenant.currencyCode),
          merchantName: tenant.businessName,
          timeoutMs: firstStageTimeoutMs(),
          executeToolCall: (call) =>
            executeAgenticChatToolForOllama(
              call.function.name,
              call.function.arguments,
              sessionId,
              tenant.agenticCheckoutEnabled
            ),
        });
        if (response) {
          return withChatTenantHeader(response, tenant.merchantSlug);
        }
        primaryFailed = true;
      }
    }

    const offline = privateWorkerUnavailable(tenant.merchantId);
    const abstained = privateWorkerAbstained(tenant.merchantId);
    const lookupSubject =
      latest?.role === 'user' && boundary === 'conversation'
        ? merchantLookupSubject(latest.content, tenant.currencyCode)
        : undefined;
    // Legacy contact-page guidance is a fallback for an abstention.
    // It must not overwrite the classified objective of a mixed question.
    const businessQuestion =
      !advice &&
      latest?.role === 'user' &&
      isBusinessFactRequest(latest.content);
    // Recovery has no authority over the shopper's account or payment.
    // Preserve the primary handlers above, then use the channel's support
    // handoff when the answer requires private or merchant-specific data.
    if (
      latest?.role === 'user' &&
      (offline ||
        boundary === 'workflow' ||
        businessQuestion ||
        (!advice &&
          !isCatalogueSelection(latest.content) &&
          (abstained || !lookupSubject)))
    ) {
      const unresolved = abstained && !businessQuestion;
      // Workflow ownership only restricts data access. Transferring the
      // conversation requires a shopper request (above) or a real outage.
      const message = offline
        ? 'I’m having trouble answering here. I’ll connect you with store support. Please keep payment details out of chat.'
        : unresolved
          ? 'What would you like help with? For store support, say “I want to speak to a human agent”.'
          : businessQuestion
            ? 'Please check the store’s contact page for current hours and locations. Store support can also confirm them.'
            : boundary !== 'workflow'
              ? 'How can I help? Tell me what you’re looking for or ask for store support if you need a person.'
              : 'For an existing order, open Orders in your account. For a new purchase, review your cart at checkout. Store support can help with other questions. Please keep payment details out of chat.';
      // A finished private notice ends its disclosure scope too. The
      // next free-form turn may request staff without replaying this one.
      const serviceComplete =
        boundary !== 'conversation' && !offline && !primaryFailed;
      const receipt = serviceComplete
        ? await terminal.issue(message)
        : undefined;
      const support = new Response(message, {
        headers: {
          ...(serviceComplete
            ? { 'x-baci-chat-boundary': 'service-complete' }
            : {}),
          ...(receipt ? { 'x-baci-shopping-state': receipt } : {}),
          'Content-Type': 'text/plain; charset=utf-8',
          'Cache-Control': 'no-store',
          ...(offline || (boundary === 'workflow' && primaryFailed)
            ? { 'x-baci-chat-fallback': 'handoff' }
            : {}),
        },
      });
      return withChatTenantHeader(
        await negotiateChatAgentUiResponse(req, support),
        tenant.merchantSlug
      );
    }
    // This connector can only guarantee a single, positive option set.
    // Avoid presenting cards that silently drop a bound or mix two SKUs.
    if (
      brief.requiresOptionClarification ||
      brief.targetBudgets ||
      brief.selections?.some(
        (s) => s.colors.length || s.storage.length || s.conditions.length
      )
    ) {
      return withChatTenantHeader(
        await negotiateChatAgentUiResponse(
          req,
          new Response(
            brief.requiresShortlist
              ? 'Which two products should I compare first?'
              : 'Which exact configuration should I check first? Please give me one model and the options you need.',
            {
              headers: {
                'Content-Type': 'text/plain; charset=utf-8',
                'Cache-Control': 'no-store',
              },
            }
          )
        ),
        tenant.merchantSlug
      );
    }
    // Only admitted shopping turns can open a spending question. Support
    // and outages take precedence over every piece of catalogue evidence.
    if (brief.requiresBudgetClarification) {
      const prompt = budgetClarification(tenant.currencyCode);
      const objective =
        advice &&
        (advice.action === 'recommend' ||
          advice.action === 'compare' ||
          advice.action === 'stock')
          ? advice
          : undefined;
      const pending =
        boundary === 'conversation' &&
        latest?.role === 'user' &&
        (objective ||
          brief.models.length === 1 ||
          brief.action === 'price' ||
          brief.action === 'stock' ||
          !!lookupSubject)
          ? await lookup.issue(
              latest.content,
              prompt,
              previous?.role === 'assistant' ? previous.content : undefined,
              objective
            )
          : undefined;
      return withChatTenantHeader(
        await negotiateChatAgentUiResponse(
          req,
          new Response(
            pending
              ? prompt
              : `Please send your product question and spending limit together in ${tenant.currencyCode} so I can check them.`,
            {
              headers: {
                ...(pending ? { 'x-baci-shopping-state': pending } : {}),
                'Content-Type': 'text/plain; charset=utf-8',
                'Cache-Control': 'no-store',
              },
            }
          )
        ),
        tenant.merchantSlug
      );
    }
    if (
      latest?.role === 'user' &&
      !brief.models.length &&
      (brief.action === 'price' ||
        brief.action === 'stock' ||
        (brief.action === 'recommend' && !brief.category))
    ) {
      return recoverMerchantLookup(
        req,
        tenant,
        privateOnly ? '' : latest.content,
        brief,
        !privateOnly && previous?.role === 'assistant'
          ? previous.content
          : undefined
      );
    }
    return await recover(brief);
  } catch (error) {
    if (isChatAbortError(error, req.signal)) {
      return createClientClosedRequestResponse();
    }

    console.error('[Agentic Chat] Error:', error);
    return new Response(
      JSON.stringify({
        error: 'Internal server error',
        message: "I'm having trouble right now. Please try again in a moment.",
      }),
      { status: 500, headers: { 'Content-Type': 'application/json' } }
    );
  }
}
