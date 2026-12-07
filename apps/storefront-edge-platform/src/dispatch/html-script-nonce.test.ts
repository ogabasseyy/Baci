import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  mintPerResponseCspNonce,
  stampScriptNoncesIfSupported,
} from './html-script-nonce';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('html-script-nonce', () => {
  it('mints unique 128-bit base64 nonces and stamps only un-nonced script elements when HTMLRewriter is available', async () => {
    const n1 = mintPerResponseCspNonce();
    const n2 = mintPerResponseCspNonce();
    expect(n1).toMatch(/^[A-Za-z0-9+/]{22}==$/);
    expect(n2).toMatch(/^[A-Za-z0-9+/]{22}==$/);
    expect(n1).not.toBe(n2);

    const rawRes = new Response('<script>1</script>', { status: 200 });
    expect(stampScriptNoncesIfSupported(rawRes, null)).toBe(rawRes);

    const bodyless = new Response(null, { status: 204 });
    expect(stampScriptNoncesIfSupported(bodyless, n1)).toBe(bodyless);

    vi.stubGlobal('HTMLRewriter', undefined);
    expect(stampScriptNoncesIfSupported(rawRes, n1)).toBe(rawRes);

    const seenAttrs: Array<{ initial: string | null; final: string | null }> =
      [];
    class FakeHtmlRewriter {
      private handler?: (el: {
        getAttribute(name: string): string | null;
        setAttribute(name: string, value: string): void;
      }) => void;
      on(
        selector: string,
        handlers: {
          element(el: {
            getAttribute(name: string): string | null;
            setAttribute(name: string, value: string): void;
          }): void;
        }
      ) {
        if (selector === 'script') this.handler = handlers.element;
        return this;
      }
      transform(res: Response): Response {
        for (const initial of [null, 'existing-nonce']) {
          let current = initial;
          this.handler?.({
            getAttribute: (name) => (name === 'nonce' ? current : null),
            setAttribute: (name, val) => {
              if (name === 'nonce') current = val;
            },
          });
          seenAttrs.push({ initial, final: current });
        }
        return new Response('transformed', {
          status: res.status,
          headers: res.headers,
        });
      }
    }
    vi.stubGlobal('HTMLRewriter', FakeHtmlRewriter);
    const transformed = stampScriptNoncesIfSupported(
      new Response(
        '<script>a</script><script nonce="existing-nonce">b</script>'
      ),
      'minted-nonce'
    );
    expect(await transformed.text()).toBe('transformed');
    expect(seenAttrs).toEqual([
      { initial: null, final: 'minted-nonce' },
      { initial: 'existing-nonce', final: 'existing-nonce' },
    ]);
  });
});
