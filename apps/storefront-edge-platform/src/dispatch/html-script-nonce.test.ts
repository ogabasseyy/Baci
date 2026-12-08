import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  extractNextBootstrapInlineScriptHashes,
  isRecognizedNextBootstrapScript,
} from './html-script-nonce';

describe('html-script-nonce Next.js RSC bootstrap SHA-256 allowlist', () => {
  it('computes SHA-256 CSP hashes for Next.js Flight init + continuation scripts, scopes directive checks, and rejects smuggled or unrelated payloads', async () => {
    expect(isRecognizedNextBootstrapScript('self.__next_f=[]')).toBe(true);
    expect(
      isRecognizedNextBootstrapScript(
        '(self.__next_f=self.__next_f||[]).push([1,"rsc"]);'
      )
    ).toBe(true);
    expect(
      isRecognizedNextBootstrapScript('self.__next_f.push([1,"chunk-2"])')
    ).toBe(true);
    expect(
      isRecognizedNextBootstrapScript('self.__next_f.push([1,"x"]);alert(1)')
    ).toBe(false);
    expect(
      isRecognizedNextBootstrapScript('self.__next_f.push(alert(1))')
    ).toBe(false);
    expect(isRecognizedNextBootstrapScript('window.__xss=1')).toBe(false);

    const initScript = '(self.__next_f=self.__next_f||[]).push([0])';
    const contScript = 'self.__next_f.push([1,"flight-chunk"])';
    const html = [
      '<!doctype html><html><body>',
      '<script src="/_next/static/chunks/main.js"></script>',
      `<script>${initScript}</script>`,
      `<script>${contScript}</script>`,
      '<script>window.__unrelatedInlinePayload=1</script>',
      '<script nonce="orphan-nonce">evilPayload()</script>',
      '</body></html>',
    ].join('');

    // Style-src nonce must NOT suppress extraction when script-src uses 'unsafe-inline'
    const [resA, resB] = await Promise.all([
      extractNextBootstrapInlineScriptHashes(
        new Response(html, {
          status: 200,
          headers: {
            'content-type': 'text/html; charset=utf-8',
            'content-security-policy':
              "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'nonce-styleOnly'",
          },
        })
      ),
      extractNextBootstrapInlineScriptHashes(
        new Response(html, {
          status: 200,
          headers: {
            'content-type': 'text/html; charset=utf-8',
            'content-security-policy': "script-src 'self' 'unsafe-inline'",
          },
        })
      ),
    ]);

    const expectedHashes = [initScript, contScript].map(
      (s) => `'sha256-${createHash('sha256').update(s).digest('base64')}'`
    );
    expect(resA.sha256Tokens).toEqual(expectedHashes);
    expect(resB.sha256Tokens).toEqual(expectedHashes);
    expect(await resA.response.text()).toBe(html);

    // Script-directive nonce passes through unbuffered with zero minted hashes
    const passthrough = new Response('<script>self.__next_f=[]</script>', {
      status: 200,
      headers: {
        'content-type': 'text/html; charset=utf-8',
        'content-security-policy': "script-src 'self' 'nonce-ssr123'",
      },
    });
    const skipped = await extractNextBootstrapInlineScriptHashes(passthrough);
    expect(skipped.response).toBe(passthrough);
    expect(skipped.sha256Tokens).toEqual([]);
  });
});
