import type { AgenticChatTenant } from '@/lib/agentic/agentic-chat-tenant';
import { budgetClarification } from '@/lib/ekaette-shopping/decision-guidance';
import {
  type Advice,
  privateWorkerAbstained,
  privateWorkerUnavailable,
  privateWorkerUnconfigured,
} from '@/lib/ekaette-shopping/private-interpretation';
import type { turnBoundary } from '@/lib/ekaette-shopping/public-shopping-scope';
import { supportUnavailable } from '@/lib/ekaette-shopping/service-guidance';
import type { turnReceipt } from '@/lib/ekaette-shopping/shopping-checkpoint';
import {
  isCatalogueSelection,
  type shoppingBrief,
} from '@/lib/ekaette-shopping/shopping-evidence';
import { withChatTenantHeader } from './chat-tenant';
import type { OgabasseyChatTurn } from './classify-ogabassey-chat-turn';
import { isBusinessFactRequest } from './fast-catalog-language';
import { merchantLookupSubject } from './get-phone-lookup-subject';
import { negotiateChatAgentUiResponse } from './negotiate-chat-agent-ui-response';
import type { pendingMerchantLookup } from './pending-merchant-lookup';
import { usesMerchantLookup } from './recover-merchant-lookup';

interface ChatTurn {
  req: Request;
  tenant: AgenticChatTenant;
  primaryFailed: boolean;
  catalogueAction: 'stock' | 'price' | 'compare' | undefined;
  boundary: ReturnType<typeof turnBoundary>;
  previous: OgabasseyChatTurn | undefined;
  latest: OgabasseyChatTurn | undefined;
  advice: Advice | undefined;
  brief: ReturnType<typeof shoppingBrief>;
  lookup: ReturnType<typeof pendingMerchantLookup>;
  terminal: ReturnType<typeof turnReceipt>;
  recover: (brief: ReturnType<typeof shoppingBrief>) => Promise<Response>;
}
export async function finishChatTurn({
  req,
  tenant,
  primaryFailed,
  catalogueAction,
  boundary,
  previous,
  latest,
  advice,
  brief,
  lookup,
  terminal,
  recover,
}: ChatTurn) {
  const privateOnly = boundary === 'private';
  const unconfigured = privateWorkerUnconfigured(tenant.merchantId);
  const abstained = privateWorkerAbstained(tenant.merchantId);
  const lookupSubject =
    latest?.role === 'user' && boundary === 'conversation'
      ? merchantLookupSubject(latest.content, tenant.currencyCode)
      : undefined;
  // An optional interpreter may be absent on a storefront. A complete
  // lookup can still use the merchant's local catalogue. A configured
  // service failing mid-turn retains the outage and handover policy.
  const catalogueOnly =
    catalogueAction === 'price' || catalogueAction === 'stock';
  const localOnly = unconfigured && !catalogueAction;
  const offline =
    privateWorkerUnavailable(tenant.merchantId) || (primaryFailed && localOnly);
  // Legacy contact-page guidance is a fallback for an abstention.
  // It must not overwrite the classified objective of a mixed question.
  const businessQuestion =
    !advice && latest?.role === 'user' && isBusinessFactRequest(latest.content);
  // Recovery has no authority over the shopper's account or payment.
  // Preserve the primary handlers above, then use the channel's support
  // handoff when the answer requires private or merchant-specific data.
  if (
    latest?.role === 'user' &&
    (offline ||
      localOnly ||
      boundary === 'workflow' ||
      businessQuestion ||
      (!advice &&
        !isCatalogueSelection(latest.content) &&
        (abstained || !lookupSubject)))
  ) {
    const unresolved =
      boundary !== 'workflow' && abstained && !businessQuestion;
    // Workflow ownership only restricts data access. Transferring the
    // conversation requires a shopper request (above) or a real outage.
    const message = offline
      ? supportUnavailable
      : localOnly && boundary !== 'workflow'
        ? 'What are you looking for? I can check a product’s price or stock. To speak with the team, use Contact support or visit the store’s Contact page.'
        : unresolved
          ? 'What would you like help with? For store support, say “I want to speak to a human agent”.'
          : businessQuestion
            ? 'Please check the store’s contact page for current hours and locations. Store support can also confirm them.'
            : boundary !== 'workflow'
              ? 'How can I help? Tell me what you’re looking for or ask for store support if you need a person.'
              : 'For an existing order, open Orders in your account. For a new purchase, review your cart at checkout. To talk to the store, say “I want to speak to a human agent”. Please keep payment details out of chat.';
    // A finished private notice ends its disclosure scope too. The
    // next free-form turn may request staff without replaying this one.
    const serviceComplete =
      boundary !== 'conversation' && !offline && !primaryFailed;
    const receipt = serviceComplete ? await terminal.issue(message) : undefined;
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
  const localLookup =
    catalogueOnly || (!privateOnly && usesMerchantLookup(brief));
  if (brief.requiresBudgetClarification && !(localLookup && brief.offerLimit)) {
    const prompt = budgetClarification(tenant.currencyCode);
    const objective = catalogueAction
      ? { action: catalogueAction, priority: null, subject: null }
      : advice;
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
  // Private prose cannot be used as a catalogue query. A typed advisory
  // goal can still be answered using just its approved fields.
  if (privateOnly && brief.action === 'recommend' && brief.category)
    return recover(brief);
  if (latest?.role === 'user' && (catalogueOnly || usesMerchantLookup(brief))) {
    return lookup.resolve(
      req,
      privateOnly ? '' : latest.content,
      brief,
      !privateOnly && previous?.role === 'assistant'
        ? previous.content
        : undefined
    );
  }
  return await recover(brief);
}
