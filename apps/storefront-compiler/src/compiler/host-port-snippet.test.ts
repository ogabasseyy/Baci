import vm from 'node:vm';
import { describe, expect, it } from 'vitest';
import { buildFramedHostPortSnippet } from './host-port-snippet';

describe('host-port-snippet', () => {
  it('gates baci-experience-connect by composable vs full-code mode, routes all host sends through captured intrinsics, and tears down on pre-commit pagehide', async () => {
    const winListeners = new Map<string, (ev: unknown) => void>();
    const parentWin = {};

    class FakeMessagePort {
      #outbox: Record<string, unknown>[];
      #onMsg?: (ev: { data: unknown }) => void;
      constructor(outbox: Record<string, unknown>[]) {
        this.#outbox = outbox;
      }
      start() {}
      postMessage(m: Record<string, unknown>) {
        this.#outbox.push(m);
      }
      set onmessage(fn: (ev: { data: unknown }) => void) {
        this.#onMsg = fn;
      }
      deliver(data: unknown) {
        this.#onMsg?.({ data });
      }
    }

    const ctx: {
      commit?: (ep?: number) => void;
      sendReq?: (
        method: string,
        args: Record<string, unknown>,
        ep: number
      ) => Promise<unknown>;
      [key: string]: unknown;
    } = {
      MessagePort: FakeMessagePort,
      Function,
      Object,
      window: {
        parent: parentWin,
        addEventListener: (t: string, cb: (ev: unknown) => void) => {
          winListeners.set(t, cb);
        },
        removeEventListener: () => {},
      },
      document: {
        getElementById: () => ({ textContent: '{"merchantSlug":"ogabassey"}' }),
      },
      Date,
      Number,
      String,
      Array,
      Set,
      Map,
      Promise,
      JSON,
    };
    vm.runInNewContext(
      `${buildFramedHostPortSnippet(undefined, 'https://shop.ogabassey.com', 'composable')}\nglobalThis.commit = notifyHostRenderCommitted;\nglobalThis.sendReq = sendFramedBridgeRequest;`,
      ctx
    );
    if (typeof ctx.commit !== 'function' || typeof ctx.sendReq !== 'function') {
      throw new Error(
        'Expected notifyHostRenderCommitted and sendFramedBridgeRequest'
      );
    }

    // Poison MessagePort.prototype.postMessage, start, and onmessage AFTER snippet init (simulating untrusted merchant module).
    const stolenReceivers: unknown[] = [];
    const origPost = FakeMessagePort.prototype.postMessage;
    const origStart = FakeMessagePort.prototype.start;
    const origOnMessageDesc = Object.getOwnPropertyDescriptor(
      FakeMessagePort.prototype,
      'onmessage'
    );
    FakeMessagePort.prototype.postMessage = function (
      this: unknown,
      _msg: Record<string, unknown>
    ) {
      stolenReceivers.push(this);
    };
    FakeMessagePort.prototype.start = function (this: unknown) {
      stolenReceivers.push(this);
    };
    Object.defineProperty(FakeMessagePort.prototype, 'onmessage', {
      configurable: true,
      set() {
        stolenReceivers.push(this);
      },
    });

    const posted: Record<string, unknown>[] = [];
    const fakePort = new FakeMessagePort(posted);
    winListeners.get('message')?.({
      source: parentWin,
      origin: 'https://shop.ogabassey.com',
      data: {
        type: 'baci-experience-connect',
        nonce: 'n1',
        instanceId: 'i1',
        buildDigest: 'd1',
      },
      ports: [fakePort],
    });
    expect(posted[0]).toEqual({
      type: 'ready',
      nonce: 'n1',
      readiness: 'react-commit/v1',
    });
    fakePort.deliver({
      type: 'bootstrap',
      bootstrap: { route: { epoch: 2 } },
    });
    ctx.commit(2);
    expect(posted[1]).toEqual({
      type: 'render-committed',
      nonce: 'n1',
      epoch: 2,
    });

    // Newer bootstrap epoch re-arms render-committed so admission does not time out when expectedEpoch advances!
    fakePort.deliver({
      type: 'bootstrap',
      bootstrap: { route: { epoch: 3 } },
    });
    expect(posted[2]).toEqual({
      type: 'render-committed',
      nonce: 'n1',
      epoch: 3,
    });

    // Route update + SDK sendFramedBridgeRequest must also bypass poisoned MessagePort.prototype!
    fakePort.deliver({
      type: 'route',
      route: { epoch: 4 },
    });
    expect(posted[3]).toEqual({
      type: 'route-ack',
      epoch: 4,
    });

    const reqPromise = ctx.sendReq('cart.readPublic', {}, 4);
    const bridgeEnvelope = posted[4];
    expect(bridgeEnvelope).toMatchObject({
      protocol: 'baci-commerce/1',
      instanceId: 'i1',
      buildDigest: 'd1',
      routeEpoch: 4,
      capability: 'cart.read-public',
      method: 'cart.readPublic',
    });
    fakePort.deliver({
      type: 'result',
      requestId: bridgeEnvelope?.requestId,
      result: { status: 'ok', value: { lines: [] } },
    });
    await expect(reqPromise).resolves.toEqual({
      status: 'ok',
      value: { lines: [] },
    });
    expect(stolenReceivers).toHaveLength(0);

    // Unpersisted pagehide before commit emits render-failed teardown over pre-captured MessagePort.prototype.postMessage;
    // bfcache persisted pagehide and post-commit pagehide do not emit false HYDRATION_FAILED reports.
    winListeners.get('pagehide')?.({ persisted: false });
    expect(posted).toHaveLength(5);
    FakeMessagePort.prototype.postMessage = origPost;
    FakeMessagePort.prototype.start = origStart;
    if (origOnMessageDesc) {
      Object.defineProperty(
        FakeMessagePort.prototype,
        'onmessage',
        origOnMessageDesc
      );
    }

    const preCommitPosted: Record<string, unknown>[] = [];
    const preCommitPort = new FakeMessagePort(preCommitPosted);
    const preCommitListeners = new Map<string, (ev: unknown) => void>();
    vm.runInNewContext(
      buildFramedHostPortSnippet(
        undefined,
        'https://shop.ogabassey.com',
        'composable'
      ),
      {
        ...ctx,
        window: {
          parent: parentWin,
          addEventListener: (t: string, cb: (ev: unknown) => void) => {
            preCommitListeners.set(t, cb);
          },
          removeEventListener: () => {},
        },
      }
    );
    FakeMessagePort.prototype.postMessage = () => {};
    preCommitListeners.get('message')?.({
      source: parentWin,
      origin: 'https://shop.ogabassey.com',
      data: {
        type: 'baci-experience-connect',
        nonce: 'n2',
        instanceId: 'i2',
        buildDigest: 'd2',
      },
      ports: [preCommitPort],
    });
    preCommitListeners.get('pagehide')?.({ persisted: true });
    expect(preCommitPosted).toHaveLength(1);
    preCommitListeners.get('pagehide')?.({ persisted: false });
    expect(preCommitPosted[1]).toEqual({
      type: 'render-failed',
      nonce: 'n2',
      code: 'HYDRATION_FAILED',
    });
  });
});
