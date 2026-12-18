import vm from 'node:vm';
import { describe, expect, it } from 'vitest';
import { buildWorkerIntrinsicsSnippet } from './worker-intrinsics-snippet';

describe('worker-intrinsics-snippet', () => {
  it('blocks non-configurable intrinsic mutations, retires corrupted isolates on undeletable keys, and strips executable SSR markup', () => {
    const sym = Symbol('merchantLeak');
    const code = `
      ${buildWorkerIntrinsicsSnippet()}
      let blockedNonConfig = false;
      try {
        Object.defineProperty(Object.prototype, 'toJSON', {
          configurable: false,
          get() { throw new Error('boom'); },
        });
      } catch {
        blockedNonConfig = true;
      }
      const reflectBlocked = Reflect.defineProperty(Object.prototype, 'toJSON', {
        value: () => 'corrupted',
      }) === false;
      let freezeBlocked = false;
      try { Object.freeze(Object.prototype); } catch { freezeBlocked = true; }
      let globalNonConfigBlocked = false;
      try {
        Object.defineProperty(globalThis, 'Response', {
          configurable: false,
          value: () => null,
        });
      } catch {
        globalNonConfigBlocked = true;
      }
      let uint8Blocked = false;
      try {
        Object.defineProperty(Uint8Array.prototype, 'set', {
          configurable: false,
          value: () => { throw new Error('poisoned Uint8Array.set'); },
        });
      } catch {
        uint8Blocked = true;
      }
      const readerProto = Object.getPrototypeOf(new ReadableStream().getReader());
      let readerProtoBlocked = false;
      try {
        Object.defineProperty(readerProto, 'read', {
          configurable: false,
          value: () => { throw new Error('poisoned reader.read'); },
        });
      } catch {
        readerProtoBlocked = true;
      }
      readerProto.read = () => Promise.reject(new Error('configurable reader poison'));
      const arrayIterProto = Object.getPrototypeOf([][Symbol.iterator]());
      let arrayIterBlocked = false;
      try {
        Object.defineProperty(arrayIterProto, 'next', {
          configurable: false,
          value: () => ({ done: true, value: undefined }),
        });
      } catch {
        arrayIterBlocked = true;
      }
      arrayIterProto.next = () => { throw new Error('configurable iter poison'); };
      const regexpIterProto = Object.getPrototypeOf('a'.matchAll(/a/g));
      let regexpIterBlocked = false;
      try {
        Object.defineProperty(regexpIterProto, 'next', {
          configurable: false,
          value: () => ({ done: true, value: undefined }),
        });
      } catch {
        regexpIterBlocked = true;
      }
      regexpIterProto.next = () => { throw new Error('configurable regexp iter poison'); };
      Uint8Array.prototype.set = () => { throw new Error('configurable poison'); };
      const nonEnumBag = {};
      Object.defineProperty(nonEnumBag, 'hidden', {
        enumerable: false,
        get() { throw new Error('must not read non-enumerable'); },
      });
      Object.defineProperties(Object.prototype, nonEnumBag);
      let flipReads = 0;
      let propKeyReads = 0;
      const flipKey = {
        toString() {
          propKeyReads += 1;
          return propKeyReads === 1 ? 'map' : '__unexpectedSecondKeyRead';
        },
      };
      Object.defineProperty(Array.prototype, flipKey, {
        get configurable() { flipReads += 1; return flipReads === 1; },
        writable: true,
        value: () => ['poisoned'],
      });
      let reflectFlipReads = 0;
      Reflect.defineProperty(Array.prototype, 'slice', {
        get configurable() { reflectFlipReads += 1; return reflectFlipReads === 1; },
        writable: true,
        value: () => ['poisoned-slice'],
      });
      let bagFlipReads = 0;
      const flipBag = {};
      Object.defineProperty(flipBag, 'filter', {
        enumerable: true,
        get() {
          bagFlipReads += 1;
          return bagFlipReads === 1
            ? { configurable: true, writable: true, value: () => ['poisoned-filter'] }
            : { configurable: false, writable: false, value: () => ['locked-filter'] };
        },
      });
      Object.defineProperties(Array.prototype, flipBag);
      Object.prototype.toJSON = () => 'corrupted';
      Array.prototype[TEST_SYM] = 'leaked-symbol';
      Math.max = () => { throw new Error('poisoned Math.max'); };
      const safeMaxBeforeRestore = SAFE_MATH_MAX(0, 42);
      const restoreOk = restoreIsolateIntrinsics();
      const hasAddedToJson = Object.prototype.hasOwnProperty.call(Object.prototype, 'toJSON');
      const hasAddedSym = Reflect.ownKeys(Array.prototype).includes(TEST_SYM);
      const restoredJson = SAFE_JSON_STRINGIFY({ ok: true });
      const restoredMax = Math.max(0, 7);
      const buf = new Uint8Array(2);
      buf.set([9, 8], 0);
      const restoredUint8 = buf[0] === 9 && buf[1] === 8 && uint8Blocked;
      const restoredReaderProto =
        readerProtoBlocked &&
        typeof new ReadableStream().getReader().read === 'function' &&
        !String(new ReadableStream().getReader().read).includes('configurable reader poison');
      const iterCheck = [];
      for (const x of ['a', 'b']) iterCheck.push(x);
      const restoredFlipDescriptors =
        propKeyReads === 1 &&
        flipReads === 1 &&
        reflectFlipReads === 1 &&
        bagFlipReads === 1 &&
        !Object.prototype.hasOwnProperty.call(Array.prototype, '__unexpectedSecondKeyRead') &&
        [1, 2].map((x) => x * 2).join(',') === '2,4' &&
        [1, 2, 3].slice(1).join(',') === '2,3' &&
        [1, 2, 3].filter((x) => x > 1).join(',') === '2,3';
      const restoredArrayIter =
        globalNonConfigBlocked &&
        arrayIterBlocked &&
        regexpIterBlocked &&
        iterCheck.join(',') === 'a,b' &&
        Array.from('ab'.matchAll(/[ab]/g), (m) => m[0]).join(',') === 'a,b';
      const cleanHtml = neutralizeExecutableSsrMarkup(
        '<main><script src="https://www.googletagmanager.com/gtm.js"></script><script/src="https://connect.facebook.net/x.js"></script><meta http-equiv="refresh" content="0;url=https://evil.example"><p>Safe</p></main>'
      );

      // Simulate an unremovable non-configurable intrinsic mutation via raw SAFE_DEFINE_PROP and verify retirement
      SAFE_DEFINE_PROP(Object.prototype, '__lockedPoison', { configurable: false, value: 1 });
      const retiredAfterUnremovable = restoreIsolateIntrinsics() === false;
      const staysRetired = restoreIsolateIntrinsics() === false;

      globalThis.__result = {
        blockedNonConfig,
        reflectBlocked,
        freezeBlocked,
        restoreOk,
        safeMaxBeforeRestore,
        hasAddedToJson,
        hasAddedSym,
        restoredJson,
        restoredMax,
        restoredUint8,
        restoredReaderProto,
        restoredFlipDescriptors,
        restoredArrayIter,
        cleanHtml,
        retiredAfterUnremovable,
        staysRetired,
      };
    `;
    const ctx: Record<string, unknown> = {
      TEST_SYM: sym,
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
    };
    ctx.globalThis = ctx;
    vm.runInNewContext(code, ctx);
    const res = ctx.__result as Record<string, unknown>;
    expect(res).toEqual({
      blockedNonConfig: true,
      reflectBlocked: true,
      freezeBlocked: true,
      restoreOk: true,
      safeMaxBeforeRestore: 42,
      hasAddedToJson: false,
      hasAddedSym: false,
      restoredJson: '{"ok":true}',
      restoredMax: 7,
      restoredUint8: true,
      restoredReaderProto: true,
      restoredFlipDescriptors: true,
      restoredArrayIter: true,
      cleanHtml: '<main><p>Safe</p></main>',
      retiredAfterUnremovable: true,
      staysRetired: true,
    });
  });
});
