import vm from 'node:vm';
import { describe, expect, it } from 'vitest';
import { buildWorkerIntrinsicsSnippet } from './worker-intrinsics-snippet';

describe('ssr-markup-sanitizer-snippet', () => {
  it('removes script, iframe, object, embed, meta, and base elements while preserving HTML comments, Turkish İ offsets, and quoted > attributes', () => {
    const ctx: Record<string, unknown> = {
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
    vm.runInNewContext(
      `${buildWorkerIntrinsicsSnippet()}\nglobalThis.clean = neutralizeExecutableSsrMarkup;`,
      ctx
    );
    const clean = ctx.clean as (html: string) => string;
    expect(
      clean(
        '<section data-hint="a > b"><!-- example: <script> --><iframe src="https://evil.example">fallback</iframe><object data="/x.swf"><p>obj fallback</p></object><embed src="/x.swf"><base href="https://evil.example/"><script>const k = "İ";</script><meta http-equiv="refresh" content="0;url=https://evil.example"><h2>Phone</h2></section>'
      )
    ).toBe(
      '<section data-hint="a > b"><!-- example: <script> --><h2>Phone</h2></section>'
    );
  });
});
