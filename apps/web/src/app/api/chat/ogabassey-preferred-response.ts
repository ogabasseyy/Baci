import type { AiChatProvider } from '@/env';
import type { AgenticChatTenant } from '@/lib/agentic/agentic-chat-tenant';
import { withChatTenantHeader } from './chat-tenant';
import { classifyOgabasseyChatTurn } from './classify-ogabassey-chat-turn';
import { tryFastCatalogResponse } from './fast-catalog-response';
import { getOgabasseyShoppingHistory } from './get-ogabassey-shopping-history';
import { negotiateChatAgentUiResponse } from './negotiate-chat-agent-ui-response';
import { runOgabasseyCatalogAgent } from './ogabassey-catalog-agent';
import { resolveOgabasseyCommerceContext } from './ogabassey-commerce-context';
import { runOgabasseyConversation } from './ogabassey-conversation';
import { buildOgabasseyOrderAction } from './ogabassey-order-action';
import { tryOgabasseyPhoneResponse } from './ogabassey-phone-response';
import {
  createClientClosedRequestResponse,
  createStaticChatFallbackResponse,
} from './route-helpers';

function personalDetailsClarification(): Response {
  return new Response(
    'What would you like help with? Please avoid sharing personal details in chat.',
    {
      headers: {
        'Content-Type': 'text/plain; charset=utf-8',
        'Cache-Control': 'no-store',
      },
    }
  );
}

export async function tryOgabasseyPreferredResponse(
  request: Request,
  messages: Array<{ role: 'user' | 'assistant' | 'system'; content: string }>,
  tenant: AgenticChatTenant,
  provider: AiChatProvider,
  remainingRouteMs: () => number
): Promise<Response | null> {
  let commerceContext: ReturnType<
    typeof resolveOgabasseyCommerceContext
  > | null = null;
  if (tenant.merchantSlug === 'ogabassey' && provider === 'auto') {
    if (request.signal.aborted) {
      return withChatTenantHeader(
        createClientClosedRequestResponse(),
        tenant.merchantSlug
      );
    }
    const action = buildOgabasseyOrderAction(messages);
    if (action) {
      const supportsOrderActions =
        request.headers.get('x-baci-chat-order-actions') === '1';
      const response = new Response(
        'You can securely view your order and payment status or request a cancellation from your account. Choose an order and confirm before any cancellation.' +
          (supportsOrderActions
            ? ''
            : '\n\nhttps://ogabassey.com/account/orders'),
        {
          headers: {
            'Content-Type': 'text/plain; charset=utf-8',
            'Cache-Control': 'no-store',
          },
        }
      );
      if (supportsOrderActions) {
        response.headers.set('x-baci-chat-action', action);
      }
      return withChatTenantHeader(
        await negotiateChatAgentUiResponse(request, response),
        tenant.merchantSlug
      );
    }
    commerceContext = resolveOgabasseyCommerceContext(messages);
    const previous = messages.at(-2);
    if (
      commerceContext.explicitPersonal ||
      (previous && classifyOgabasseyChatTurn(previous).collectsContact)
    ) {
      return withChatTenantHeader(
        await negotiateChatAgentUiResponse(
          request,
          personalDetailsClarification()
        ),
        tenant.merchantSlug
      );
    }
    const phoneHistory = commerceContext.isolateHistory
      ? getOgabasseyShoppingHistory(messages)
      : messages;
    if (!resolveOgabasseyCommerceContext(phoneHistory).guarded) {
      const phone = await tryOgabasseyPhoneResponse(
        request,
        // Let the orchestrator see the boundary before resolving a checkpoint.
        messages,
        tenant,
        remainingRouteMs()
      );
      if (phone) return phone;
    }
  }

  const catalog = await tryFastCatalogResponse(
    request,
    messages,
    tenant,
    provider
  );
  if (catalog) return catalog;
  if (tenant.merchantSlug !== 'ogabassey' || provider !== 'auto') return null;
  if (request.signal.aborted) {
    return withChatTenantHeader(
      createClientClosedRequestResponse(),
      tenant.merchantSlug
    );
  }

  const last = messages.at(-1);
  if (
    last?.role === 'user' &&
    /\b(?:checkout|how\s+(?:do|can|to)\s+(?:i\s+)?pay|payment\s+methods?|bank\s+transfer)\b/i.test(
      last.content
    )
  ) {
    return withChatTenantHeader(
      await negotiateChatAgentUiResponse(
        request,
        new Response(
          'For a new purchase, add the item to your cart and use checkout. For an existing order, check your account orders or contact the store. Please do not send payment details in chat.',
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

  if (
    last?.role === 'user' &&
    /\b(?:delivery|shipping)\b/i.test(last.content)
  ) {
    return withChatTenantHeader(
      await negotiateChatAgentUiResponse(
        request,
        new Response(
          'For current delivery options and fees, check checkout with your delivery address or contact the store.',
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

  const catalogAgent = await runOgabasseyCatalogAgent({
    abortSignal: request.signal,
    chatProvider: provider,
    tenant,
    messages,
    timeoutMs: remainingRouteMs(),
  });
  if (catalogAgent) {
    if (request.signal.aborted) {
      return withChatTenantHeader(
        createClientClosedRequestResponse(),
        tenant.merchantSlug
      );
    }
    return withChatTenantHeader(
      await negotiateChatAgentUiResponse(
        request,
        new Response(catalogAgent.text, {
          headers: {
            'Content-Type': 'text/plain; charset=utf-8',
            'Cache-Control': 'no-store',
          },
        }),
        catalogAgent.events
      ),
      tenant.merchantSlug
    );
  }

  const conversation = await runOgabasseyConversation({
    abortSignal: request.signal,
    chatProvider: provider,
    merchantName: tenant.businessName,
    merchantSlug: tenant.merchantSlug,
    messages,
    timeoutMs: remainingRouteMs(),
  });
  commerceContext ??= resolveOgabasseyCommerceContext(messages);
  const response =
    conversation ??
    (commerceContext.needsClarification
      ? personalDetailsClarification()
      : commerceContext.guarded
        ? new Response(
            'For a new purchase, use your cart and checkout. For an existing order or delivery help, open your account orders or contact the store. Please do not share personal or payment details in chat.',
            {
              headers: {
                'Content-Type': 'text/plain; charset=utf-8',
                'Cache-Control': 'no-store',
              },
            }
          )
        : createStaticChatFallbackResponse());
  if (response.headers.get('x-baci-chat-fallback') === 'static') {
    console.warn(
      'agentic_chat_provider',
      JSON.stringify({
        event: 'static_fallback',
        reason: conversation ? 'provider_fallback' : 'no_preferred_reply',
        surface: 'ogabassey_conversation',
      })
    );
  }
  if (request.signal.aborted) {
    return withChatTenantHeader(
      createClientClosedRequestResponse(),
      tenant.merchantSlug
    );
  }
  return withChatTenantHeader(
    await negotiateChatAgentUiResponse(request, response),
    tenant.merchantSlug
  );
}
