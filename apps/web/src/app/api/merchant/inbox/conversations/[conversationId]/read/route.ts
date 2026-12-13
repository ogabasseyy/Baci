import type { NextRequest } from 'next/server';
import { z } from 'zod';
import { readMerchantInboxJsonBody } from '@/lib/chatwoot/merchant-inbox-body';
import { markMerchantInboxConversationRead } from '@/lib/chatwoot/merchant-inbox-extra-client';
import { scheduleMerchantInboxRealtimeNotify } from '@/lib/chatwoot/merchant-inbox-realtime';
import {
  merchantInboxError,
  merchantInboxJson,
  resolveMerchantInboxRequest,
} from '@/lib/chatwoot/merchant-inbox-request';
import { checkCsrfProtection } from '@/lib/csrf';
import { merchantInboxConversationIdSchema } from '@/schemas/merchant-inbox';

const readBodySchema = z
  .strictObject({
    ownershipToken: z.string().max(128).optional(),
  })
  .optional();

/** Marks a bound conversation as seen by the merchant so unread counts clear. */
export async function POST(
  request: NextRequest,
  context: { params: Promise<{ conversationId: string }> }
) {
  const csrf = await checkCsrfProtection(request);
  if (!csrf.valid) return merchantInboxError(403, 'Forbidden', 'forbidden');

  const resolved = await resolveMerchantInboxRequest(request, 'edit');
  if (!resolved.ok) return resolved.response;

  const { conversationId: rawConversationId } = await context.params;
  const conversationId =
    merchantInboxConversationIdSchema.safeParse(rawConversationId);
  if (!conversationId.success) {
    return merchantInboxError(400, 'Invalid request', 'invalid_request');
  }

  let ownershipToken: string | undefined;
  const contentLength = request.headers.get('content-length');
  if (contentLength !== '0' && request.body) {
    const rawBody = await readMerchantInboxJsonBody(request);
    if (rawBody.ok) {
      const parsed = readBodySchema.safeParse(rawBody.body);
      if (!parsed.success) {
        return merchantInboxError(400, 'Invalid request', 'invalid_request');
      }
      ownershipToken = parsed.data?.ownershipToken;
    }
  }

  const result = await markMerchantInboxConversationRead(resolved.binding, {
    conversationId: conversationId.data,
    ...(ownershipToken ? { ownershipToken } : {}),
  });
  if (!result.ok) {
    return result.code === 'not_found'
      ? merchantInboxError(404, 'Conversation not found', 'not_found')
      : merchantInboxError(
          503,
          'Messages are temporarily unavailable',
          'temporarily_unavailable'
        );
  }
  scheduleMerchantInboxRealtimeNotify({
    merchantId: resolved.merchantId,
    conversationId: conversationId.data,
    kind: 'update',
  });
  return merchantInboxJson({ ok: true });
}
