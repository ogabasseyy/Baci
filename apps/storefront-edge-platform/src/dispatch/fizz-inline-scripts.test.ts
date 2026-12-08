import { describe, expect, it } from 'vitest';
import { isRecognizedReactFizzInlineScript } from './fizz-inline-scripts';

describe('isRecognizedReactFizzInlineScript', () => {
  it('recognizes both React 19 stable and Next.js canary $RX preambles, trailing $RT semicolons, and rejects smuggled expressions', () => {
    expect(
      isRecognizedReactFizzInlineScript(
        'requestAnimationFrame(function(){$RT=performance.now()})'
      )
    ).toBe(true);
    expect(
      isRecognizedReactFizzInlineScript(
        'requestAnimationFrame(function(){$RT=performance.now()});;'
      )
    ).toBe(true);

    const canaryRx =
      '$RX=function(b,c,d,e,f){var a=document.getElementById(b);a&&(b=a.previousSibling,b.data="$!",a=a.dataset,null!=c&&(a.dgst=c),d&&(a.msg=d),e&&(a.stck=e),f&&(a.cstck=f),b._reactRetry&&b._reactRetry())};$RX("B:0","ERR_1")';
    const stableRx =
      '$RX=function(b,c,d,e,f){var a=document.getElementById(b);a&&(b=a.previousSibling,b.data="$!",a=a.dataset,c&&(a.dgst=c),d&&(a.msg=d),e&&(a.stck=e),f&&(a.cstck=f),b._reactRetry&&b._reactRetry())};$RX("B:0","ERR_1")';
    expect(isRecognizedReactFizzInlineScript(canaryRx)).toBe(true);
    expect(isRecognizedReactFizzInlineScript(stableRx)).toBe(true);

    expect(
      isRecognizedReactFizzInlineScript(
        `${stableRx};fetch("https://evil.example")`
      )
    ).toBe(false);
    expect(
      isRecognizedReactFizzInlineScript(
        'requestAnimationFrame(function(){$RT=performance.now()});evil()'
      )
    ).toBe(false);
  });
});
