import vm from 'node:vm';
import { describe, expect, it } from 'vitest';
import { buildWorkerIntrinsicsSnippet } from './worker-intrinsics-snippet';

describe('worker-intrinsic-mutation-guards', () => {
  it('blocks Proxy and Proxy.revocable around protected intrinsics while allowing plain application proxies', () => {
    const ctx: Record<string, unknown> = {
      performance,
      Response,
      Request,
      Headers,
      ReadableStream,
      URL,
      URLSearchParams,
      AbortController,
      AbortSignal,
      TextEncoder,
      TextDecoder,
      Int16Array,
    };
    ctx.globalThis = ctx;
    vm.runInNewContext(
      `
      ${buildWorkerIntrinsicsSnippet()}
      let blockedProxyPreventExt = false;
      try {
        Object.preventExtensions(new Proxy(Array.prototype, {}));
      } catch {
        blockedProxyPreventExt = true;
      }
      let blockedRevocableProxy = false;
      try {
        Proxy.revocable(Object.prototype, {});
      } catch {
        blockedRevocableProxy = true;
      }
      let blockedNonConfigOnProxy = false;
      try {
        Object.defineProperty(Proxy, 'revocable', { configurable: false, value: () => null });
      } catch {
        blockedNonConfigOnProxy = true;
      }
      let blockedDiscoveredGlobalProxy = false;
      try {
        new Proxy(Int16Array.prototype, {});
      } catch {
        blockedDiscoveredGlobalProxy = true;
      }
      Int16Array.prototype.__leakedProp = 'temp';
      const plainProxy = new Proxy({ count: 3 }, { get: (t, k) => t[k] });
      const plainRevocable = Proxy.revocable([1, 2], {});
      globalThis.Proxy = function fakeProxy() {};
      const restoredHealthy = restoreIsolateIntrinsics();
      const cleanedDiscoveredProto = !Object.prototype.hasOwnProperty.call(
        Int16Array.prototype,
        '__leakedProp'
      );
      let stillBlocksAfterRestore = false;
      try {
        new Proxy(Array.prototype, {});
      } catch {
        stillBlocksAfterRestore = true;
      }
      globalThis.__res = {
        blockedProxyPreventExt,
        blockedRevocableProxy,
        blockedNonConfigOnProxy,
        blockedDiscoveredGlobalProxy,
        cleanedDiscoveredProto,
        plainCount: plainProxy.count,
        revocableLen: plainRevocable.proxy.length,
        arrayProtoExtensible: Object.isExtensible(Array.prototype),
        restoredHealthy,
        stillBlocksAfterRestore,
      };
      `,
      ctx
    );
    expect(ctx.__res).toEqual({
      blockedProxyPreventExt: true,
      blockedRevocableProxy: true,
      blockedNonConfigOnProxy: true,
      blockedDiscoveredGlobalProxy: true,
      cleanedDiscoveredProto: true,
      plainCount: 3,
      revocableLen: 2,
      arrayProtoExtensible: true,
      restoredHealthy: true,
      stillBlocksAfterRestore: true,
    });
  });
});
