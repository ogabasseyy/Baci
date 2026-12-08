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

    // React 19 / Next.js 16 Fizz Suspense streaming completion scripts ($RC, $RS, $RX, $RR, $RT bootstrap)
    const fizzRaf = 'requestAnimationFrame(function(){$RT=performance.now()});';
    const fizzRcDef =
      '$RB=[];$RV=function(a){$RT=performance.now();for(var b=0;b<a.length;b+=2){var c=a[b],e=a[b+1];null!==e.parentNode&&e.parentNode.removeChild(e);var f=c.parentNode;if(f){var g=c.previousSibling,h=0;do{if(c&&8===c.nodeType){var d=c.data;if("/$"===d||"/&"===d)if(0===h)break;else h--;else"$"!==d&&"$?"!==d&&"$~"!==d&&"$!"!==d&&"&"!==d||h++}d=c.nextSibling;f.removeChild(c);c=d}while(c);for(;e.firstChild;)f.insertBefore(e.firstChild,c);g.data="$";g._reactRetry&&requestAnimationFrame(g._reactRetry)}}a.length=0};\n$RC=function(a,b){if(b=document.getElementById(b))(a=document.getElementById(a))?(a.previousSibling.data="$~",$RB.push(a,b),2===$RB.length&&("number"!==typeof $RT?requestAnimationFrame($RV.bind(null,$RB)):(a=performance.now(),setTimeout($RV.bind(null,$RB),2300>a&&2E3<a?2300-a:$RT+300-a)))):b.parentNode.removeChild(b)};';
    const fizzRcCall = '$RC("B:1","S:1")';
    expect(isRecognizedNextBootstrapScript(fizzRaf)).toBe(true);
    expect(isRecognizedNextBootstrapScript(fizzRcDef)).toBe(true);
    expect(isRecognizedNextBootstrapScript(`${fizzRcDef}${fizzRcCall}`)).toBe(
      true
    );
    expect(isRecognizedNextBootstrapScript(fizzRcCall)).toBe(true);
    expect(isRecognizedNextBootstrapScript('$RS("S:0","P:0")')).toBe(true);
    expect(
      isRecognizedNextBootstrapScript('$RX("B:2","digest-1",null,null,null)')
    ).toBe(true);
    expect(
      isRecognizedNextBootstrapScript(
        '$RR("B:0","S:0",[["/_next/static/css/app.css","next"]])'
      )
    ).toBe(true);
    expect(isRecognizedNextBootstrapScript('$RC("B:1","S:1");alert(1)')).toBe(
      false
    );
    expect(isRecognizedNextBootstrapScript('$RC(alert(1),"S:1")')).toBe(false);

    const initScript = '(self.__next_f=self.__next_f||[]).push([0])';
    const contScript = 'self.__next_f.push([1,"flight-chunk"])';
    const html = [
      '<!doctype html><html><body>',
      '<script src="/_next/static/chunks/main.js"></script>',
      `<script>${fizzRaf}</script>`,
      `<script>${fizzRcDef}</script>`,
      `<script>${fizzRcCall}</script>`,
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

    const expectedHashes = [
      fizzRaf,
      fizzRcDef,
      fizzRcCall,
      initScript,
      contScript,
    ].map((s) => `'sha256-${createHash('sha256').update(s).digest('base64')}'`);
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

    // Streams >8 MiB HTML with a per-response cryptographic CSP nonce injected ONLY onto recognized early/late Next & Fizz inline scripts while stripping forged nonces from unrecognized scripts
    const earlyChunk = new TextEncoder().encode(
      '<!doctype html><html><body><script>self.__next_f=[]</script><script nonce="forged-early">evilEarly()</script>'
    );
    const megabyteChunk = new Uint8Array(1024 * 1024).fill(0x61);
    const lateFizzChunk = new TextEncoder().encode(
      '<script>$RC("B:9","S:9")</script><script nonce="forged-late">evilLate()</script></body></html>'
    );
    let emitted = 0;
    const oversizedStream = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (emitted === 0) {
          emitted += 1;
          controller.enqueue(earlyChunk);
          return;
        }
        if (emitted <= 9) {
          emitted += 1;
          controller.enqueue(megabyteChunk);
          return;
        }
        controller.enqueue(lateFizzChunk);
        controller.close();
      },
    });
    const streamed = await extractNextBootstrapInlineScriptHashes(
      new Response(oversizedStream, {
        status: 200,
        headers: {
          'content-type': 'text/html; charset=utf-8',
          'content-security-policy': "script-src 'self' 'unsafe-inline'",
        },
      })
    );
    expect(streamed.response.status).toBe(200);
    expect(streamed.sha256Tokens).toHaveLength(1);
    const mintedToken = streamed.sha256Tokens[0] ?? '';
    expect(mintedToken).toMatch(/^'nonce-[A-Za-z0-9+/=]{24}'$/);
    const rawNonce = mintedToken.slice("'nonce-".length, -1);
    const streamedText = await streamed.response.text();
    expect(streamedText).toContain(
      `<script nonce="${rawNonce}">self.__next_f=[]</script>`
    );
    expect(streamedText).toContain(
      `<script nonce="${rawNonce}">$RC("B:9","S:9")</script>`
    );
    expect(streamedText).toContain('<script>evilEarly()</script>');
    expect(streamedText).toContain('<script>evilLate()</script>');
    expect(streamedText).not.toContain('forged-early');
    expect(streamedText).not.toContain('forged-late');
  });
});
