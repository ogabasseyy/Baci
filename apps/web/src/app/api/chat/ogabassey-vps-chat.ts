import 'server-only';
import type { NextRequest } from 'next/server';
import { directChatEnabled } from '@/components/storefront/direct-chat-enabled';
import type { AgenticChatTenant } from '@/lib/agentic/agentic-chat-tenant';
import { admitPaidPhoneShopping } from '@/lib/ekaette-shopping/admit-paid-phone-shopping';
import { readShoppingStateHeader } from '@/lib/ekaette-shopping/read-shopping-state-header';
import { readBoundedJsonBody } from '@/lib/events/read-bounded-json-body';
import { getTrustedClientIdentifier } from '@/lib/rate-limit-client';
import { vpsCardReference } from '@/schemas/ogabassey-vps-card-reference';
import { ogabasseyVpsReplySchema } from '@/schemas/ogabassey-vps-reply';
import { storefrontAgentUiContract as ui } from '@/schemas/storefront-agent-ui-contract';
import { acceptsAgentUi } from './accepts-agent-ui';
import { acceptsShoppingNarration } from './accepts-shopping-narration';
import { withChatTenantHeader } from './chat-tenant';
import {
  classifyOgabasseyChatTurn,
  type OgabasseyChatTurn,
} from './classify-ogabassey-chat-turn';
import { eligibleShoppingQuestion } from './eligible-shopping-question';
import { getOgabasseyShoppingHistory } from './get-ogabassey-shopping-history';
import { negotiateChatAgentUiResponse } from './negotiate-chat-agent-ui-response';
import { ogabasseyVpsCard } from './ogabassey-vps-card';
import { readOgabasseyChatCardContext } from './read-ogabassey-chat-card-context';
import { generateChatSessionId, withTimeout } from './route-helpers';
import { verifyVpsCardContext } from './verify-vps-card-context';
import { vpsShoppingState } from './vps-shopping-state';

type Tenant = Pick<
  AgenticChatTenant,
  'merchantSlug' | 'merchantId' | 'currencyCode'
>;

export async function tryOgabasseyVpsChat(
  request: Request,
  messages: OgabasseyChatTurn[],
  tenant: Tenant,
  remainingMs: number
): Promise<Response | null> {
  const token = process.env.OGABASSEY_VPS_CHAT_TOKEN?.trim();
  // Host and Origin limit browser routing. This remains a public shopping
  // endpoint subject to the route's pre-provider IP limit, not browser auth.
  const h = request.headers;
  const host = h.get('host')?.toLowerCase();
  const last = messages.at(-1);
  if (
    !token ||
    token.length < 32 ||
    remainingMs < 2000 ||
    request.signal.aborted ||
    !directChatEnabled(tenant.merchantSlug) ||
    process.env.OGABASSEY_VPS_CHAT_ENABLED !== 'true' ||
    tenant.currencyCode !== 'NGN' ||
    (host !== 'ogabassey.com' && host !== 'www.ogabassey.com') ||
    h.get('origin') !== `https://${host}` ||
    !acceptsAgentUi(request) ||
    h.get(ui.productSelectionHeader) !== '1' ||
    h.get(ui.santaLetterHeader) === '1' ||
    h.get(ui.viewOnlyCartHeader) === '1' ||
    last?.role !== 'user' ||
    last.content.length > 1500
  )
    return null;
  const intent = classifyOgabasseyChatTurn(last);
  if (
    intent.currentPersonal ||
    intent.currentCommerce ||
    intent.isolatesShoppingHistory
  )
    return null;
  // Never send session identifiers, headers, signed shopping state or checkout transcripts.
  // The widget seeds an assistant greeting before the first shopper turn.
  // It may mention payment plans, but contributes no shopping history.
  const start = messages.findIndex((m) => m.role === 'user');
  const conversation = messages.slice(start).filter((m) => m.role !== 'system');
  const shopping = getOgabasseyShoppingHistory(conversation);
  // Resume with the first new shopper question after a private boundary.
  // Ignore even product references in a checkout acknowledgement.
  const history = shopping.slice(
    shopping.findIndex((turn) => turn.role === 'user')
  );
  const previous = conversation.at(-2);
  if (previous && classifyOgabasseyChatTurn(previous).collectsContact)
    return null;
  // An explicit Options choice or a complete SKU can be rechecked remotely.
  // Ordinary cards cannot encode all the shopper's constraints and budget.
  if (h.has('x-baci-shopping-state')) {
    const cardContext =
      previous?.role === 'assistant'
        ? readOgabasseyChatCardContext(previous.content)
        : undefined;
    const focus = cardContext?.focus;
    const saved = readShoppingStateHeader(h.get('x-baci-shopping-state'));
    // Opaque checkpoints and constrained choices must stay with the planner
    // that can load them and apply the verified Options selection.
    if (
      !saved ||
      saved.checkpoint ||
      saved.journey ||
      saved.budget ||
      saved.targets.some((t) => t.budget || t.unverifiedRequirements)
    )
      return null;
    const single =
      cardContext?.cards.length === 1 ? cardContext.cards[0] : undefined;
    const complete =
      single &&
      'variantId' in single &&
      single.variantId &&
      saved.targets.length === 1 &&
      saved.productIds?.[0] === single.id;
    if (!complete && (!focus || !('variantId' in focus) || !focus.variantId))
      return null;
  }
  // Reconstruct prior choices by ID on the server. Never forward past free text.
  const prior = history
    .slice(0, -1)
    .filter((m) => m.role === 'assistant')
    .slice(-4);
  const groups = prior
    .flatMap((m) => {
      const context = readOgabasseyChatCardContext(m.content);
      if (!context) return [];
      // The VPS uses recency to identify focus. Preserve display order for
      // comparisons and repeat only the selected reference, never its text.
      const { groups, cards, focus } = context;
      return focus && cards.length > 1 ? [...groups, [focus]] : groups;
    })
    .filter((group) => group.length > 0)
    .slice(-4);
  // Keep complete UI events. A partial comparison could change what "the last one" means.
  if (groups.some((group) => group.length > 3)) return null;
  const hints = groups.flatMap((cards) => {
    const group = cards.map((c) =>
      vpsCardReference.safeParse({
        id: c.id,
        slug: 'slug' in c ? c.slug : null,
        variantId: 'variantId' in c ? c.variantId : null,
      })
    );
    return group.every((v) => v.success) ? [group.map((v) => v.data)] : [];
  });
  if (groups.length !== hints.length) return null;
  if (!eligibleShoppingQuestion(last.content, hints.length > 0)) return null;
  // Reserve time for both catalogue reads and the storefront fallback.
  // Do not start an attempt that cannot get a useful provider window.
  const lookupMs = 1800;
  const reserveMs = 2000 + 2 * 900 + lookupMs * (hints.length ? 2 : 1);
  const fetchMs = Math.min(7500, remainingMs - reserveMs);
  if (fetchMs < 2000) return null;
  try {
    // Reject over-budget visitors before charging the store or reading
    // client-supplied catalogue references. Never persist a raw address.
    const visitor = generateChatSessionId(
      getTrustedClientIdentifier(request as NextRequest)
    );
    if (
      !(await admitPaidPhoneShopping(
        `${tenant.merchantId}:${visitor}`,
        'visitor'
      )) ||
      request.signal.aborted ||
      !(await admitPaidPhoneShopping(tenant.merchantId, 'vps')) ||
      request.signal.aborted
    )
      return null;
    const historySignal = AbortSignal.any([
      request.signal,
      AbortSignal.timeout(lookupMs),
    ]);
    const context = await withTimeout(
      verifyVpsCardContext(tenant.merchantId, hints, historySignal),
      lookupMs,
      'History verification timed out'
    );
    if (!context || historySignal.aborted) return null;
    const signal = AbortSignal.any([
      request.signal,
      AbortSignal.timeout(Math.floor(fetchMs)),
    ]);
    const response = await fetch(
      'https://api.ekaette.site/api/v1/baci/web-chat',
      {
        method: 'POST',
        cache: 'no-store',
        redirect: 'error',
        signal,
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          merchantId: tenant.merchantId,
          messages: [{ role: 'user', content: last.content }],
          ...(context.length ? { context } : {}),
        }),
      }
    );
    if (
      !response.ok ||
      !response.headers.get('content-type')?.startsWith('application/json') ||
      Number(response.headers.get('content-length')) > 16384
    )
      return null;
    const parsed = await readBoundedJsonBody(response, 16384);
    if (!parsed.ok) return null;
    const reply = ogabasseyVpsReplySchema.parse(parsed.body);
    if (reply.merchantId !== tenant.merchantId || signal.aborted) return null;
    // This pilot returns prose and product references, with no typed intent,
    // chosen index or budget. Only the shared planner can distinguish a price
    // comparison from a recommendation and retain the decision for follow-ups.
    if (reply.products.length > 1) return null;
    const cardSignal = AbortSignal.any([
      request.signal,
      AbortSignal.timeout(lookupMs),
    ]);
    const cards = await withTimeout(
      Promise.all(
        reply.products.map((ref) =>
          ogabasseyVpsCard(tenant.merchantId, ref, 'reply', cardSignal)
        )
      ),
      lookupMs,
      'Product verification timed out'
    );
    const verified = cards.filter((p) => p !== null);
    const products = verified.map(
      ({ verifiedOffer: _offer, option: _option, ...product }) => product
    );
    if (
      cardSignal.aborted ||
      !products.length ||
      products.length !== cards.length
    )
      return null;
    const prices = new Set(products.map((p) => p.price));
    // Stock wording is never sourced from model prose. A complete SKU is
    // needed before Baci can attest to a particular configuration.
    const stockClaim =
      /\b(?:stocks?|stocked|availability|available|unavailable|orderable|sold out|ready to (?:order|buy)|can (?:order|buy)|we have)\b/i.test(
        reply.text
      );
    // A list of individually valid prices can still be attributed to the
    // wrong phone. Render every monetary claim from its own verified card.
    // Even a neutral-sounding description of a specific SKU can contain
    // unsupported claims. Baci owns the entire offer for any exact choice.
    const needsOffer =
      stockClaim ||
      reply.text.includes('₦') ||
      verified.some((card) => !!card.selection);
    if (needsOffer && verified.some((card) => !card.verifiedOffer)) return null;
    const offer = needsOffer
      ? verified.map((card) => card.verifiedOffer).join('\n')
      : undefined;
    if (!acceptsShoppingNarration(reply.text, products, prices, offer))
      return null;
    // Check the prose separately before keeping it alongside the live offer.
    // A selected card alone says nothing about whether the shopper asked for advice.
    const advice =
      offer &&
      !stockClaim &&
      !reply.text.includes('₦') &&
      acceptsShoppingNarration(reply.text, products, prices);
    const text = advice
      ? [reply.text, offer].join('\n\n')
      : (offer ?? reply.text);
    const events = products.length
      ? [
          {
            type: 'present_products' as const,
            intent: 'discover' as const,
            title: 'Products I found',
            products,
          },
        ]
      : [];
    const res = await negotiateChatAgentUiResponse(
      request,
      new Response(text, {
        headers: {
          'Content-Type': 'text/plain; charset=utf-8',
          'Cache-Control': 'no-store',
          'x-baci-chat-backend': 'ekaette-vps',
        },
      }),
      events
    );
    const state = vpsShoppingState(verified);
    if (state) res.headers.set('x-baci-shopping-state', state);
    return withChatTenantHeader(res, tenant.merchantSlug);
  } catch {
    // The remote path is read-only. Local shopping can safely answer on failure.
    return null;
  }
}
