import type { AgenticChatTenant } from '@/lib/agentic/agentic-chat-tenant';
import { getCurrencyConfig } from '@/lib/currency';
import {
  advisoryQuestion,
  type shoppingBrief,
} from '@/lib/ekaette-shopping/shopping-evidence';
import { withChatTenantHeader } from './chat-tenant';
import { negotiateChatAgentUiResponse } from './negotiate-chat-agent-ui-response';
import {
  createStaticChatFallbackResponse,
  getSafeChatBackendErrorMessage,
  isChatAbortError,
} from './route-helpers';
import { runChatProviderChain } from './run-chat-provider-chain';

export function createAdvisoryRecovery(
  req: Request,
  tenant: AgenticChatTenant,
  sessionId: string,
  remainingRouteMs: () => number
) {
  // Both a direct question and a verified correction use the same
  // provider projection. A receipt never restores the raw transcript.
  return async (brief: ReturnType<typeof shoppingBrief>) => {
    const recoveryMessages = [
      {
        role: 'user' as const,
        content: JSON.stringify(advisoryQuestion(brief)),
      },
    ];
    let result: Awaited<ReturnType<typeof runChatProviderChain>> | null = null;
    try {
      result = await runChatProviderChain({
        catalogTenant: { merchantId: tenant.merchantId },
        wifiOnly: brief.wifiOnly,
        messages: recoveryMessages,
        limit: brief.budget,
        models: brief.models,
        selection: Object.values(brief.options).some((values) => values.length)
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
}
