import { tryOgabasseyPreferredResponse } from '@/app/api/chat/ogabassey-preferred-response';
import type { AiChatProvider } from '@/env';
import type { AgenticChatTenant } from '@/lib/agentic/agentic-chat-tenant';
import {
  isCatalogueSelection,
  ownedProducts,
} from '@/lib/ekaette-shopping/catalogue-operands';
import { pendingContact } from '@/lib/ekaette-shopping/pending-contact';
import {
  interpretPrivately,
  privateAdvice,
  privateWorkerUnconfigured,
  withAdvice,
} from '@/lib/ekaette-shopping/private-interpretation';
import { turnBoundary } from '@/lib/ekaette-shopping/public-shopping-scope';
import { supportUnavailable } from '@/lib/ekaette-shopping/service-guidance';
import { turnReceipt } from '@/lib/ekaette-shopping/shopping-checkpoint';
import { shoppingBrief } from '@/lib/ekaette-shopping/shopping-evidence';
import {
  activeWorkflowMessages,
  shoppingTurnContext,
} from '@/lib/ekaette-shopping/shopping-turn-context';
import { tryMerchantListingTurn } from '@/lib/ekaette-shopping/try-merchant-listing-turn';
import { withChatTenantHeader } from './chat-tenant';
import type { OgabasseyChatTurn } from './classify-ogabassey-chat-turn';
import { classifyOgabasseyChatTurn } from './classify-ogabassey-chat-turn';
import { createAdvisoryRecovery } from './create-advisory-recovery';
import { renderCatalogResponse } from './fast-catalog-response';
import { merchantLookupRequest } from './get-phone-lookup-subject';
import { negotiateChatAgentUiResponse } from './negotiate-chat-agent-ui-response';
import {
  pendingMerchantLookup,
  unavailableCatalogue,
} from './pending-merchant-lookup';
import { withTimeout } from './route-helpers';

// Without private interpretation, admit only the existing catalogue
// connector's structured operations. Parse the operation before deriving
// limits so initial requests and signed resumptions use the same contract.
function catalogueOperation(text: string, currency: string) {
  const subject = merchantLookupRequest(text, currency);
  if (!subject && !isCatalogueSelection(text)) return;
  const { spans, overflow } = ownedProducts(text);
  if (overflow || spans.length === 2) return 'compare' as const;
  // A listing without a specific price request must be sellable.
  return subject?.kind === 'price' ? ('price' as const) : ('stock' as const);
}

export async function prepareChatTurn(
  req: Request,
  tenant: AgenticChatTenant,
  sanitizedMessages: OgabasseyChatTurn[],
  sessionId: string,
  chatProvider: AiChatProvider,
  remainingRouteMs: () => number
) {
  const recover = createAdvisoryRecovery(
    req,
    tenant,
    sessionId,
    remainingRouteMs
  );
  const lookup = pendingMerchantLookup(tenant, remainingRouteMs);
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
  const context = shoppingTurnContext(exchange);
  // A free-form complaint can ask for a person even when it mentions
  // payment. The worker can only assign ownership here. A form, active
  // service exchange or solicited private reply stays on Baci.
  const ownershipOnly =
    boundary === 'workflow' &&
    current?.role === 'user' &&
    classifyOgabasseyChatTurn(current).currentCommerce &&
    !context.isolated &&
    !pendingContact(exchange);
  const owner = ownershipOnly
    ? await interpretPrivately(tenant.merchantId, current.content, req.signal)
    : undefined;
  const connectToStaff = async () => {
    const handoff = new Response(supportUnavailable, {
      headers: {
        'Content-Type': 'text/plain; charset=utf-8',
        'Cache-Control': 'no-store',
        'x-baci-chat-fallback': 'handoff',
      },
    });
    return withChatTenantHeader(
      await negotiateChatAgentUiResponse(req, handoff),
      tenant.merchantSlug
    );
  };
  if (owner?.action === 'handoff') return connectToStaff();
  if (
    boundary === 'conversation' &&
    !req.signal.aborted &&
    remainingRouteMs() > 0
  ) {
    const ms = Math.max(1, Math.min(6000, remainingRouteMs()));
    const signal = AbortSignal.any([req.signal, AbortSignal.timeout(ms)]);
    try {
      const selection = await withTimeout(
        tryMerchantListingTurn({
          tenant,
          messages: exchange,
          checkpoint: req.headers.get('x-baci-shopping-state'),
          signal,
        }),
        ms,
        'Catalogue deadline reached'
      );
      if (signal.aborted) return unavailableCatalogue(req, tenant);
      if (selection)
        return renderCatalogResponse(req, tenant, selection.reply, selection);
    } catch {
      return unavailableCatalogue(req, tenant);
    }
  }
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
  const advice =
    boundary === 'workflow'
      ? undefined
      : await privateAdvice(tenant.merchantId, exchange, req.signal);
  if (advice?.action === 'handoff') return connectToStaff();
  // The primary can continue a live checkout. Once shopping resumes,
  // neither the prompt nor its private replies belong in the shopping window.
  const providerMessages = privateOnly
    ? []
    : boundary === 'workflow'
      ? activeWorkflowMessages(exchange)
      : withAdvice(context.messages, advice);
  // Construct this projection even on abstention and unknown categories.
  // A generic provider never inherits a primary provider's transcript.
  const latest = exchange.at(-1);
  const catalogueAction =
    boundary === 'conversation' &&
    latest?.role === 'user' &&
    privateWorkerUnconfigured(tenant.merchantId)
      ? catalogueOperation(latest.content, tenant.currencyCode)
      : undefined;
  const brief = shoppingBrief(
    latest?.role === 'user' &&
      boundary !== 'workflow' &&
      (!privateOnly || advice)
      ? latest.content
      : '',
    tenant.currencyCode,
    catalogueAction
      ? { action: catalogueAction, priority: null, subject: null }
      : advice
  );
  return {
    providerMessages,
    catalogueAction,
    privateOnly,
    boundary,
    previous,
    latest,
    advice,
    brief,
    lookup,
    terminal,
    recover,
  } as const;
}
