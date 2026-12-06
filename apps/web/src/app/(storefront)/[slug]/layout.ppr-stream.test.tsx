import { renderToReadableStream } from 'react-dom/server';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  createDeferred,
  getStorefrontShellSnapshotBase,
  resetStorefrontLayoutTestState,
  StorefrontLayout,
} from './layout.test-utils';

describe('storefront layout streaming', () => {
  beforeEach(() => {
    resetStorefrontLayoutTestState();
  });

  it('streams visible route content while the tenant and header are still pending', async () => {
    const params = createDeferred<{ slug: string }>();
    const controller = new AbortController();
    const stream = await renderToReadableStream(
      StorefrontLayout({
        params: params.promise,
        children: <main>Visible before tenant resolution</main>,
      }),
      {
        signal: controller.signal,
        onError(error) {
          if (!controller.signal.aborted) throw error;
        },
      }
    );
    const reader = stream.getReader();
    const decoder = new TextDecoder();
    let html = '';
    try {
      while (!html.includes('Visible before tenant resolution')) {
        const { value, done } = await reader.read();
        if (done) break;
        html += decoder.decode(value, { stream: true });
      }
      const view = new DOMParser().parseFromString(html, 'text/html');
      const main = view.querySelector(
        '.storefront-ppr-static-shell__content main'
      );
      expect(main?.textContent).toBe('Visible before tenant resolution');
      expect(main?.closest('[hidden]')).toBeNull();
      expect(getStorefrontShellSnapshotBase).not.toHaveBeenCalled();
    } finally {
      controller.abort();
      await reader.cancel();
    }
  });
});
