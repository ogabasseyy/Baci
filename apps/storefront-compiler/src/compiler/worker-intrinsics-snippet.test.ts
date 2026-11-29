import vm from 'node:vm';
import { describe, expect, it } from 'vitest';
import { buildWorkerIntrinsicsSnippet } from './worker-intrinsics-snippet';

describe('worker-intrinsics-snippet', () => {
  it('deletes newly added properties on snapshotted intrinsics, preserves pre-captured Math.max, and strips executable SSR markup without visible text', () => {
    const sym = Symbol('merchantLeak');
    const code = `
      ${buildWorkerIntrinsicsSnippet()}
      Object.prototype.toJSON = () => 'corrupted';
      Array.prototype[TEST_SYM] = 'leaked-symbol';
      Math.max = () => { throw new Error('poisoned Math.max'); };
      const safeMaxBeforeRestore = SAFE_MATH_MAX(0, 42);
      restoreIsolateIntrinsics();
      const hasAddedToJson = Object.prototype.hasOwnProperty.call(Object.prototype, 'toJSON');
      const hasAddedSym = Reflect.ownKeys(Array.prototype).includes(TEST_SYM);
      const restoredJson = SAFE_JSON_STRINGIFY({ ok: true });
      const restoredMax = Math.max(0, 7);
      const cleanHtml = neutralizeExecutableSsrMarkup(
        '<main><script src="https://www.googletagmanager.com/gtm.js"></script><script/src="https://connect.facebook.net/x.js"></script><meta http-equiv="refresh" content="0;url=https://evil.example"><p>Safe</p></main>'
      );
      globalThis.__result = {
        safeMaxBeforeRestore,
        hasAddedToJson,
        hasAddedSym,
        restoredJson,
        restoredMax,
        cleanHtml,
      };
    `;
    const ctx: Record<string, unknown> = {
      TEST_SYM: sym,
      performance,
      Response,
      Request,
      Headers,
      URL,
      URLSearchParams,
      AbortController,
      AbortSignal,
      TextEncoder,
      TextDecoder,
    };
    ctx.globalThis = ctx;
    vm.runInNewContext(code, ctx);
    const res = ctx.__result as {
      safeMaxBeforeRestore: number;
      hasAddedToJson: boolean;
      hasAddedSym: boolean;
      restoredJson: string;
      restoredMax: number;
      cleanHtml: string;
    };
    expect(res.safeMaxBeforeRestore).toBe(42);
    expect(res.hasAddedToJson).toBe(false);
    expect(res.hasAddedSym).toBe(false);
    expect(res.restoredJson).toBe('{"ok":true}');
    expect(res.restoredMax).toBe(7);
    expect(res.cleanHtml).toBe('<main><p>Safe</p></main>');
    expect(res.cleanHtml).not.toContain('googletagmanager');
    expect(res.cleanHtml).not.toContain('&lt;script');
  });
});
