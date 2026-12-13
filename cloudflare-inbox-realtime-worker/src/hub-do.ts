import { DurableObject } from 'cloudflare:workers';

export interface InboxWakeupEvent {
  conversationId?: number;
  kind: 'message' | 'update';
  at: number;
}

const MAX_SOCKETS_PER_MERCHANT = 100;

/**
 * One Durable Object per merchantId. Uses the WebSocket Hibernation API so
 * idle connected merchant apps incur zero duration cost. Holds zero PII: it
 * only fans out tiny wakeup frames telling connected devices to refetch.
 */
export class MerchantInboxHubDO extends DurableObject {
  constructor(ctx: DurableObjectState, env: unknown) {
    super(ctx, env);
    // Reply to client heartbeats without waking the DO from hibernation.
    // biome-ignore lint/correctness/noUndeclaredVariables: Cloudflare Workers runtime global
    const heartbeatPair = new WebSocketRequestResponsePair('ping', 'pong');
    this.ctx.setWebSocketAutoResponse(heartbeatPair);
  }

  override fetch(request: Request): Response {
    if (request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') {
      return new Response('Expected WebSocket upgrade', { status: 426 });
    }
    const existing = this.ctx.getWebSockets();
    if (existing.length >= MAX_SOCKETS_PER_MERCHANT) {
      return new Response('Too many active connections', { status: 429 });
    }

    // biome-ignore lint/correctness/noUndeclaredVariables: Cloudflare Workers runtime global
    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);
    this.ctx.acceptWebSocket(server);
    return new Response(null, { status: 101, webSocket: client });
  }

  /** RPC called by the Worker fetch handler after HMAC verification. */
  broadcastWakeup(event: InboxWakeupEvent): { delivered: number } {
    const payload = JSON.stringify({
      type: 'wakeup',
      kind: event.kind,
      at: event.at,
      ...(event.conversationId !== undefined
        ? { conversationId: event.conversationId }
        : {}),
    });
    let delivered = 0;
    for (const socket of this.ctx.getWebSockets()) {
      try {
        socket.send(payload);
        delivered += 1;
      } catch {
        try {
          socket.close(1011, 'Send failed');
        } catch {
          // Socket already closed.
        }
      }
    }
    return { delivered };
  }

  override webSocketMessage(_ws: WebSocket, _message: string | ArrayBuffer) {
    // Heartbeats ('ping') are answered automatically by setWebSocketAutoResponse.
    // Clients never push chat data over this wakeup channel.
  }

  override webSocketClose(ws: WebSocket, code: number, reason: string) {
    try {
      ws.close(code, reason);
    } catch {
      // Already closing.
    }
  }

  override webSocketError(ws: WebSocket) {
    try {
      ws.close(1011, 'WebSocket error');
    } catch {
      // Already closed.
    }
  }
}
