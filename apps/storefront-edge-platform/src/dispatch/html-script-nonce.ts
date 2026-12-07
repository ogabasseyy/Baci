interface HtmlRewriterLike {
  on(
    selector: string,
    handlers: {
      element(el: {
        getAttribute(name: string): string | null;
        setAttribute(name: string, value: string): unknown;
      }): void;
    }
  ): { transform(res: Response): Response };
}

export function mintPerResponseCspNonce(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin);
}

export function stampScriptNoncesIfSupported(
  originResponse: Response,
  nonce: string | null
): Response {
  if (!nonce || originResponse.body === null) return originResponse;
  const Rewriter = (globalThis as { HTMLRewriter?: new () => HtmlRewriterLike })
    .HTMLRewriter;
  if (!Rewriter) return originResponse;
  return new Rewriter()
    .on('script', {
      element(el) {
        if (!el.getAttribute('nonce')) {
          el.setAttribute('nonce', nonce);
        }
      },
    })
    .transform(originResponse);
}
