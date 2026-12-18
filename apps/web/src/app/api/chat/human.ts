import { after } from 'next/server';
import { z } from 'zod';
import { resolveAgenticChatTenant } from '@/lib/agentic/agentic-chat-tenant';
import {
  recordChatCustomerMessage,
  sha256Hex,
} from '@/lib/chatwoot/chat-event-intake';
import { sendChatEventPush } from '@/lib/chatwoot/chat-event-push';
import { alertMerchantOfHandover } from '@/lib/chatwoot/chat-handover-alert';
import { directConfigured, directInbox } from '@/lib/chatwoot/direct-inbox';
import { scheduleMerchantInboxRealtimeNotify } from '@/lib/chatwoot/merchant-inbox-realtime';
import { resolveCatalogTenant } from '@/lib/ekaette-shopping/catalog-tenant';
import { withChatTenantHeader } from './chat-tenant';

const token = z.string().regex(/^[0-9a-f-]{72}$/);
const turn = z.object({
  role: z.enum(['user', 'assistant']),
  content: z
    .string()
    .min(1)
    .max(10000)
    .refine((v) => !v.includes('\0') && !/[\ud800-\udfff]/u.test(v)),
});
const schema = z.discriminatedUnion('op', [
  z.strictObject({
    op: z.literal('start'),
    token,
    messages: z.array(turn).min(1).max(200),
  }),
  z.strictObject({
    op: z.literal('send'),
    token,
    messages: z.array(turn).length(1),
    clientMessageId: z.uuid(),
  }),
  z.strictObject({
    op: z.literal('poll'),
    token,
    after: z.number().int().nonnegative(),
  }),
]);
export async function humanRequest(req: Request, raw: unknown) {
  const parsed = schema.safeParse(raw);
  if (
    !parsed.success ||
    (req.headers.has('x-baci-human-chat') &&
      req.headers.get('x-baci-human-chat') !== parsed.data.op) ||
    (parsed.data.op !== 'poll' && parsed.data.messages.at(-1)?.role !== 'user')
  )
    return new Response(null, { status: 400 });
  const tenant =
    (await resolveAgenticChatTenant(req)) ?? (await resolveCatalogTenant(req));
  if (
    !tenant ||
    tenant.merchantSlug !== req.headers.get('x-baci-storefront-slug')
  )
    return new Response(null, { status: 403 });
  if (!directConfigured())
    return withChatTenantHeader(
      new Response(null, {
        status: 503,
        headers: {
          'x-baci-support-unavailable': 'unconfigured',
          'cache-control': 'private,no-store',
        },
      }),
      tenant.merchantSlug
    );
  const { token: secret, ...command } = parsed.data;
  const execute = () =>
    directInbox(tenant.merchantId, {
      ...command,
      hash: sha256Hex(secret),
    });
  // Replay an ambiguous write once under the same capability and message ID.
  const result =
    (await execute()) ?? (command.op === 'poll' ? null : await execute());
  if (!result) return new Response(null, { status: 503 });
  if (result.missing)
    return withChatTenantHeader(
      Response.json(
        { missing: true },
        { status: 404, headers: { 'Cache-Control': 'private, no-store' } }
      ),
      tenant.merchantSlug
    );
  const id = result.conversation?.id;
  if (command.op !== 'poll' && id && !result.closed) {
    const directMessageId =
      result.message?.id ?? result.conversation?.lastMessage?.id;
    const chat = { merchantId: tenant.merchantId, conversationId: id };
    scheduleMerchantInboxRealtimeNotify({ ...chat, kind: 'message' });
    if (command.op === 'send') {
      const event = {
        directMessageId,
        ...chat,
        customerName: 'Storefront guest',
        preview: 'A customer replied in your storefront inbox.',
        eventKey: `direct-message-${id}-${command.clientMessageId}`,
      };
      after(async () => {
        const recorded = await recordChatCustomerMessage(event);
        if (
          recorded.ok &&
          recorded.outcome === 'notified' &&
          !recorded.duplicate
        )
          await sendChatEventPush(event);
      });
    }
    // The idempotent notification intake owns deduplication. The original
    // transaction may have committed without returning to this handler.
    if (command.op === 'start')
      after(async () => {
        await alertMerchantOfHandover({
          directMessageId,
          ...chat,
          eventKey: `direct-handover-${id}`,
          customerName: 'Storefront guest',
        });
      });
  }
  return withChatTenantHeader(
    Response.json(
      {
        closed: result.closed === true,
        messages: (result.messages ?? []).map(({ id, text, sender }) => ({
          id,
          text,
          sender,
        })),
      },
      { headers: { 'Cache-Control': 'private, no-store' } }
    ),
    tenant.merchantSlug
  );
}
