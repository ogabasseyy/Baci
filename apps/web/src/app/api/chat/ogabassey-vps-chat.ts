import 'server-only';
import type { AgenticChatTenant } from '@/lib/agentic/agentic-chat-tenant';
import { readBoundedJsonBody } from '@/lib/events/read-bounded-json-body';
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
import { withTimeout } from './route-helpers';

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
  const h = request.headers;
  const host = h.get('host')?.toLowerCase();
  const last = messages.at(-1);
  if (
    !token ||
    token.length < 32 ||
    remainingMs < 2000 ||
    request.signal.aborted ||
    tenant.merchantSlug !== 'ogabassey' ||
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
  const history = getOgabasseyShoppingHistory(messages);
  if (history.length !== messages.filter((m) => m.role !== 'system').length)
    return null;
  // Reconstruct prior choices by ID on the server. Never forward past free text.
  const prior = history
    .slice(0, -1)
    .filter((m) => m.role === 'assistant')
    .slice(-4);
  const context = prior.flatMap((m) => {
    const cards = readOgabasseyChatCardContext(m.content)?.cards;
    if (!cards?.length) return [];
    const group = cards.slice(0, 3).map((c) =>
      vpsCardReference.safeParse({
        id: c.id,
        variantId: 'variantId' in c ? c.variantId : null,
      })
    );
    return group.every((v) => v.success) ? [group.map((v) => v.data)] : [];
  });
  if (history.length > 1 && !context.length) return null;
  if (!eligibleShoppingQuestion(last.content, context.length > 0)) return null;
  const deadline = Math.min(7500, Math.floor(remainingMs / 2));
  const signal = AbortSignal.any([
    request.signal,
    AbortSignal.timeout(deadline),
  ]);
  try {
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
    const cards = await withTimeout(
      Promise.all(
        reply.products.map((ref) => ogabasseyVpsCard(tenant.merchantId, ref))
      ),
      1800,
      'Product verification timed out'
    );
    const products = cards.filter((p) => p !== null);
    if (
      signal.aborted ||
      products.length !== cards.length ||
      new Set(products.map((p) => p.id)).size !== products.length
    )
      return null;
    const prices = new Set(products.map((p) => p.price));
    if (!acceptsShoppingNarration(reply.text, products, prices)) return null;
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
      new Response(reply.text, {
        headers: {
          'Content-Type': 'text/plain; charset=utf-8',
          'Cache-Control': 'no-store',
          'x-baci-chat-backend': 'ekaette-vps',
        },
      }),
      events
    );
    return withChatTenantHeader(res, tenant.merchantSlug);
  } catch {
    // The remote path is read-only. Local shopping can safely answer on failure.
    return null;
  }
}
