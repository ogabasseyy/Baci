import vm from 'node:vm';
import { describe, expect, it } from 'vitest';
import { buildFramedHostPortSnippet } from './host-port-snippet';

describe('host-port-snippet', () => {
  it('gates baci-experience-connect by composable vs full-code mode, emits ready + render-committed, and tears down host frame on pagehide self-navigation', () => {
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
      [key: string]: unknown;
    } = {
      MessagePort: FakeMessagePort,
      Function,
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
      `${buildFramedHostPortSnippet(undefined, 'https://shop.ogabassey.com', 'composable')}\nglobalThis.commit = notifyHostRenderCommitted;`,
      ctx
    );
    if (typeof ctx.commit !== 'function') {
      throw new Error('Expected notifyHostRenderCommitted');
    }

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

    // Unpersisted pagehide before commit emits render-failed teardown over pre-captured MessagePort.prototype.postMessage;
    // bfcache persisted pagehide and post-commit pagehide do not emit false HYDRATION_FAILED reports.
    const origPost = FakeMessagePort.prototype.postMessage;
    FakeMessagePort.prototype.postMessage = () => {};
    winListeners.get('pagehide')?.({ persisted: false });
    expect(posted).toHaveLength(2);
    FakeMessagePort.prototype.postMessage = origPost;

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
