import 'server-only';
import { z } from 'zod';
import type { AgenticChatTenant } from '@/lib/agentic/agentic-chat-tenant';
import { storefrontAgentUiContract as ui } from '@/schemas/storefront-agent-ui-contract';
import { acceptsAgentUi } from './accepts-agent-ui';
import { withChatTenantHeader } from './chat-tenant';
import {
  classifyOgabasseyChatTurn,
  type OgabasseyChatTurn,
} from './classify-ogabassey-chat-turn';
import { getOgabasseyShoppingHistory } from './get-ogabassey-shopping-history';
import { negotiateChatAgentUiResponse } from './negotiate-chat-agent-ui-response';
import { ogabasseyVpsCard } from './ogabassey-vps-card';
import { readOgabasseyChatCardContext } from './read-ogabassey-chat-card-context';
import { withTimeout } from './route-helpers';

const replySchema = z.strictObject({
  merchantId: z.guid(),
  text: z.string().trim().min(1).max(2400),
  products: z
    .array(
      z.strictObject({
        id: z.guid(),
        slug: z
          .string()
          .max(180)
          .regex(/^[a-z0-9][a-z0-9_-]*$/),
        variantId: z.guid().nullable(),
        price: z.number().positive().finite().nullable(),
      })
    )
    .max(3),
});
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
  const turns = history.slice(-12).map((m) => ({
    role: m.role,
    content:
      m.role === 'assistant'
        ? (readOgabasseyChatCardContext(m.content)?.text ?? m.content)
        : m.content,
  }));
  if (turns.some((t) => t.content.length > 2400)) return null;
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
          messages: turns,
        }),
      }
    );
    if (
      !response.ok ||
      !response.headers.get('content-type')?.startsWith('application/json') ||
      Number(response.headers.get('content-length')) > 16384
    )
      return null;
    const reply = replySchema.parse(await response.json());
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
