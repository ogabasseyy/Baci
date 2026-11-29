import vm from 'node:vm';
import { describe, expect, it } from 'vitest';
import { buildRuntimeDomPrimitivesSnippet } from './runtime-dom-primitives';
import { buildRuntimeNetworkLockdownSnippet } from './runtime-network-lockdown';

describe('runtime-subframe-insertion-guard', () => {
  it('blocks DOMParser subframe parsing and rejects inserting parser-created or detached iframe/object nodes via appendChild, append, or importNode', () => {
    class FakeNode {
      childNodes: FakeNode[] = [];
      appendChild(child: FakeNode) {
        this.childNodes.push(child);
        return child;
      }
      insertBefore(child: FakeNode) {
        this.childNodes.unshift(child);
        return child;
      }
      replaceChild(child: FakeNode) {
        this.childNodes = [child];
        return child;
      }
    }
    class FakeElement extends FakeNode {
      readonly #tag: string;
      constructor(tag: string, kids: FakeNode[] = []) {
        super();
        this.#tag = tag.toUpperCase();
        this.childNodes = kids;
      }
      get tagName() {
        return this.#tag;
      }
      querySelector(sel: string): FakeElement | null {
        const targets = new Set(
          sel
            .split(',')
            .map((s) => s.trim().toUpperCase())
            .filter(Boolean)
        );
        for (const child of this.childNodes) {
          if (child instanceof FakeElement) {
            if (targets.has(child.tagName)) return child;
            const nested = child.querySelector(sel);
            if (nested) return nested;
          }
        }
        return null;
      }
      append(...nodes: FakeNode[]) {
        this.childNodes.push(...nodes);
      }
    }
    class FakeDocument extends FakeNode {
      body = new FakeElement('BODY');
      createElement(tag: string) {
        return new FakeElement(tag);
      }
      importNode(node: FakeNode) {
        return node;
      }
      adoptNode(node: FakeNode) {
        return node;
      }
    }
    class FakeDOMParser {
      parseFromString(markup: string, _type?: string) {
        const hasIframe = /iframe/i.test(markup);
        return {
          documentElement: new FakeElement(
            'HTML',
            hasIframe ? [new FakeElement('IFRAME')] : [new FakeElement('DIV')]
          ),
        };
      }
    }

    const docInst = new FakeDocument();
    const winInst = {
      location: { origin: 'https://shop.ogabassey.com' },
      fetch: async () => ({ ok: true }),
    };
    const ctx: Record<string, unknown> = {
      URL,
      Request,
      ReadableStream,
      Promise,
      TypeError,
      RegExp,
      Node: FakeNode,
      Element: FakeElement,
      Document: FakeDocument,
      DOMParser: FakeDOMParser,
      window: winInst,
      document: docInst,
    };
    ctx.globalThis = ctx;

    vm.runInNewContext(
      `${buildRuntimeDomPrimitivesSnippet()}\n${buildRuntimeNetworkLockdownSnippet()}\nlockClientNetworkIntrinsics('https://shop.ogabassey.com');`,
      ctx
    );

    const parser = new FakeDOMParser();
    expect(() =>
      parser.parseFromString('<iframe></iframe>', 'text/html')
    ).toThrow(/is disabled/);

    // Even if an unguarded iframe or wrapper containing an iframe existed in memory, insertion fails closed
    const rawIframe = new FakeElement('IFRAME');
    const wrapperWithIframe = new FakeElement('DIV', [rawIframe]);
    expect(() => docInst.body.appendChild(rawIframe)).toThrow(/is disabled/);
    expect(() => docInst.body.append(wrapperWithIframe)).toThrow(/is disabled/);
    expect(() => docInst.importNode(wrapperWithIframe)).toThrow(/is disabled/);

    // Safe elements still insert cleanly
    const safeDiv = new FakeElement('DIV');
    docInst.body.appendChild(safeDiv);
    expect(docInst.body.childNodes).toContain(safeDiv);
  });
});
