import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MerchantInboxHubDO } from './hub-do';

interface FakeSocket {
  send: ReturnType<typeof vi.fn>;
  close: ReturnType<typeof vi.fn>;
}

function makeSocket(
  opts: { throwOnSend?: boolean; throwOnClose?: boolean } = {}
): FakeSocket {
  return {
    send: vi.fn(() => {
      if (opts.throwOnSend) throw new Error('broken pipe');
    }),
    close: vi.fn(() => {
      if (opts.throwOnClose) throw new Error('already closed');
    }),
  };
}

describe('MerchantInboxHubDO', () => {
  const OriginalResponse = globalThis.Response;
  let autoResponsePairs: Array<{ request: string; response: string }> = [];
  let createdPairs: [FakeSocket, FakeSocket][] = [];

  beforeEach(() => {
    autoResponsePairs = [];
    createdPairs = [];
    vi.stubGlobal(
      'WebSocketRequestResponsePair',
      class {
        request: string;
        response: string;
        constructor(request: string, response: string) {
          this.request = request;
          this.response = response;
          autoResponsePairs.push({ request, response });
        }
      }
    );
    vi.stubGlobal(
      'WebSocketPair',
      class {
        0: FakeSocket;
        1: FakeSocket;
        constructor() {
          const pair: [FakeSocket, FakeSocket] = [makeSocket(), makeSocket()];
          this[0] = pair[0];
          this[1] = pair[1];
          createdPairs.push(pair);
        }
      }
    );
    // Node's Fetch Response rejects status 101; simulate Cloudflare's 101 Response.
    vi.stubGlobal(
      'Response',
      class FakeResponse {
        status: number;
        webSocket?: unknown;
        body: BodyInit | null;
        constructor(
          body?: BodyInit | null,
          init?: ResponseInit & { webSocket?: unknown }
        ) {
          if (init?.status === 101) {
            this.status = 101;
            this.webSocket = init.webSocket;
            this.body = body ?? null;
            return;
          }
          // biome-ignore lint/correctness/noConstructorReturn: delegate non-101 statuses to real Response
          return new OriginalResponse(body, init) as unknown as FakeResponse;
        }
      }
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  function createHub(initialSockets: FakeSocket[] = []) {
    const sockets = [...initialSockets];
    const ctx = {
      setWebSocketAutoResponse: vi.fn(),
      getWebSockets: vi.fn(() => sockets),
      acceptWebSocket: vi.fn((ws: FakeSocket) => {
        sockets.push(ws);
      }),
    };
    const hub = new MerchantInboxHubDO(
      ctx as unknown as DurableObjectState,
      {}
    );
    return { hub, ctx, sockets };
  }

  it('registers ping/pong hibernation auto-response in constructor', () => {
    const { ctx } = createHub();
    expect(ctx.setWebSocketAutoResponse).toHaveBeenCalledTimes(1);
    expect(autoResponsePairs).toEqual([{ request: 'ping', response: 'pong' }]);
  });

  it('returns 426 for non-WebSocket requests, 429 at socket cap, and 101 on valid upgrade', () => {
    const { hub, ctx } = createHub();

    const nonWs = hub.fetch(new Request('https://hub/ws'));
    expect(nonWs.status).toBe(426);

    const upgraded = hub.fetch(
      new Request('https://hub/ws', { headers: { Upgrade: 'websocket' } })
    ) as Response & { webSocket?: unknown };
    expect(upgraded.status).toBe(101);
    expect(ctx.acceptWebSocket).toHaveBeenCalledWith(createdPairs[0][1]);
    expect(upgraded.webSocket).toBe(createdPairs[0][0]);

    const fullHub = createHub(Array.from({ length: 100 }, () => makeSocket()));
    const capped = fullHub.hub.fetch(
      new Request('https://hub/ws', { headers: { Upgrade: 'websocket' } })
    );
    expect(capped.status).toBe(429);
  });

  it('broadcasts wakeup frames to healthy sockets and closes failing ones', () => {
    const healthy = makeSocket();
    const broken = makeSocket({ throwOnSend: true });
    const alreadyClosed = makeSocket({ throwOnSend: true, throwOnClose: true });
    const { hub } = createHub([healthy, broken, alreadyClosed]);

    const result = hub.broadcastWakeup({
      kind: 'message',
      conversationId: 42,
      at: 1_800_000_000_000,
    });
    expect(result).toEqual({ delivered: 1 });
    expect(healthy.send).toHaveBeenCalledWith(
      JSON.stringify({
        type: 'wakeup',
        kind: 'message',
        at: 1_800_000_000_000,
        conversationId: 42,
      })
    );
    expect(broken.close).toHaveBeenCalledWith(1011, 'Send failed');
    expect(alreadyClosed.close).toHaveBeenCalledWith(1011, 'Send failed');
  });

  it('handles webSocketClose and webSocketError cleanly even if socket.close throws', () => {
    const { hub } = createHub();
    const open = makeSocket();
    const throwing = makeSocket({ throwOnClose: true });

    hub.webSocketClose(open as unknown as WebSocket, 1000, 'bye');
    expect(open.close).toHaveBeenCalledWith(1000, 'bye');

    hub.webSocketError(open as unknown as WebSocket);
    expect(open.close).toHaveBeenCalledWith(1011, 'WebSocket error');

    expect(() =>
      hub.webSocketClose(throwing as unknown as WebSocket, 1000, 'bye')
    ).not.toThrow();
    expect(() =>
      hub.webSocketError(throwing as unknown as WebSocket)
    ).not.toThrow();
  });
});
