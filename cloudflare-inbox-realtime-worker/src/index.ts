import { verifyNotifyRequest, verifyWsToken } from './auth';
import { type InboxWakeupEvent, MerchantInboxHubDO } from './hub-do';

export { MerchantInboxHubDO };

export interface Env {
  INBOX_HUB: DurableObjectNamespace<MerchantInboxHubDO>;
  INBOX_REALTIME_SECRET?: string;
}

const MAX_NOTIFY_BODY_BYTES = 2_048;

function jsonResponse(body: Record<string, unknown>, status = 200): Response {
  return Response.json(body, {
    status,
    headers: { 'Cache-Control': 'no-store' },
  });
}

async function readBoundedText(
  request: Request,
  maxBytes: number
): Promise<string | null> {
  const reader = request.body?.getReader();
  if (!reader) return '';
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel();
        return null;
      }
      chunks.push(value);
    }
  } catch {
    return null;
  }
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(merged);
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    const secret = env.INBOX_REALTIME_SECRET?.trim() ?? '';

    if (url.pathname === '/health' && request.method === 'GET') {
      return jsonResponse({ ok: true });
    }

    if (!secret) {
      return jsonResponse({ error: 'Not configured' }, 503);
    }

    if (url.pathname === '/ws' && request.method === 'GET') {
      if (request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') {
        return jsonResponse({ error: 'WebSocket upgrade required' }, 426);
      }
      const verified = await verifyWsToken(
        url.searchParams.get('token'),
        secret
      );
      if (!verified) {
        return jsonResponse({ error: 'Unauthorized' }, 401);
      }
      const stub = env.INBOX_HUB.getByName(verified.merchantId);
      return stub.fetch(request);
    }

    if (url.pathname === '/notify' && request.method === 'POST') {
      const rawBody = await readBoundedText(request, MAX_NOTIFY_BODY_BYTES);
      if (rawBody === null) {
        return jsonResponse({ error: 'Payload too large' }, 413);
      }
      const payload = await verifyNotifyRequest({
        rawBody,
        timestampHeader: request.headers.get('x-inbox-timestamp'),
        signatureHeader: request.headers.get('x-inbox-signature'),
        secret,
      });
      if (!payload) {
        return jsonResponse({ error: 'Unauthorized' }, 401);
      }
      const stub = env.INBOX_HUB.getByName(payload.merchantId);
      const event: InboxWakeupEvent = {
        kind: payload.kind,
        at: Date.now(),
        ...(payload.conversationId !== undefined
          ? { conversationId: payload.conversationId }
          : {}),
      };
      const result = await stub.broadcastWakeup(event);
      return jsonResponse({ ok: true, delivered: result.delivered });
    }

    return jsonResponse({ error: 'Not found' }, 404);
  },
};
