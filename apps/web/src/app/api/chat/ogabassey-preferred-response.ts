import type { AiChatProvider } from '@/env';
import type { AgenticChatTenant } from '@/lib/agentic/agentic-chat-tenant';
import { merchantShopping } from '@/lib/ekaette-shopping/merchant-shopping';
import { pendingContact } from '@/lib/ekaette-shopping/pending-contact';
import { withChatTenantHeader } from './chat-tenant';
import { tryFastCatalogResponse } from './fast-catalog-response';
import { negotiateChatAgentUiResponse } from './negotiate-chat-agent-ui-response';
import { runOgabasseyCatalogAgent } from './ogabassey-catalog-agent';
import { resolveOgabasseyCommerceContext } from './ogabassey-commerce-context';
import { runOgabasseyConversation } from './ogabassey-conversation';
import { buildOgabasseyOrderAction } from './ogabassey-order-action';
import { tryOgabasseyPhoneResponse } from './ogabassey-phone-response';
import { tryOgabasseyVpsChat } from './ogabassey-vps-chat';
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
  let support = false;
  let decided = false;
  let commerceContext: ReturnType<
    typeof resolveOgabasseyCommerceContext
  > | null = null;
  if (merchantShopping(tenant) && provider === 'auto') {
    if (request.signal.aborted) {
      return withChatTenantHeader(
        createClientClosedRequestResponse(),
        tenant.merchantSlug
      );
    }
    commerceContext = resolveOgabasseyCommerceContext(messages);
    if (commerceContext.explicitPersonal || pendingContact(messages)) {
      return withChatTenantHeader(
        await negotiateChatAgentUiResponse(
          request,
          personalDetailsClarification()
        ),
        tenant.merchantSlug
      );
    }
    const response = await tryOgabasseyPhoneResponse(
      request,
      messages,
      tenant,
      remainingRouteMs(),
      (intent) => {
        decided = true;
        support = intent === 'support' || intent === 'other';
      }
    );
    if (response) return response;
    // A one-message pilot cannot resume a conversation, resolve a saved
    // selection or second-guess a completed planner decision.
    if (
      tenant.merchantSlug === 'ogabassey' &&
      !decided &&
      !request.headers.has('x-baci-shopping-state') &&
      messages.filter((t) => t.role === 'user').length === 1
    ) {
      const remote = await tryOgabasseyVpsChat(
        request,
        messages,
        tenant,
        remainingRouteMs()
      );
      if (remote) return remote;
    }
    const action =
      tenant.merchantSlug === 'ogabassey' &&
      !decided &&
      buildOgabasseyOrderAction(messages);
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
  }
  const catalog = support
    ? null
    : await tryFastCatalogResponse(request, messages, tenant, provider);
  if (catalog) return catalog;
  if (tenant.merchantSlug !== 'ogabassey' || provider !== 'auto') return null;
  if (request.signal.aborted) {
    return withChatTenantHeader(
      createClientClosedRequestResponse(),
      tenant.merchantSlug
    );
  }

  const catalogAgent = support
    ? null
    : await runOgabasseyCatalogAgent({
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

  const conversation =
    !decided && commerceContext?.guarded && !commerceContext.needsClarification
      ? null
      : await runOgabasseyConversation({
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
            'For a new purchase, review your cart and delivery options at checkout. For an existing order or delivery help, open your account orders or contact the store. Please do not share personal or payment details in chat.',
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
