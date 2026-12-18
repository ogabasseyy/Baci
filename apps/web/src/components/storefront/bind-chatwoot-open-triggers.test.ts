// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from 'vitest';
import { bindChatwootOpenTriggers } from './bind-chatwoot-open-triggers';
import { requestChatwootOpen } from './request-chatwoot-open';

afterEach(() => {
  vi.unstubAllGlobals();
  Reflect.deleteProperty(document, 'prerendering');
  document.body.innerHTML = '';
});

describe('bindChatwootOpenTriggers', () => {
  it('returns a no-op cleanup during SSR without window', () => {
    vi.stubGlobal('window', undefined);
    const unbind = bindChatwootOpenTriggers(vi.fn());
    expect(() => unbind()).not.toThrow();
  });

  it('fires on requestChatwootOpen() and [data-chatwoot-open] clicks even with stopped propagation', () => {
    const onOpen = vi.fn();
    const unbind = bindChatwootOpenTriggers(onOpen);

    const openBtn = document.createElement('button');
    openBtn.setAttribute('data-chatwoot-open', '');
    const nestedSpan = document.createElement('span');
    openBtn.appendChild(nestedSpan);
    const otherBtn = document.createElement('button');
    document.body.append(openBtn, otherBtn);

    otherBtn.click();
    expect(onOpen).not.toHaveBeenCalled();

    nestedSpan.addEventListener('click', (event) => event.stopPropagation());
    nestedSpan.click();
    requestChatwootOpen();
    expect(onOpen).toHaveBeenCalledTimes(2);

    unbind();
    nestedSpan.click();
    requestChatwootOpen();
    expect(onOpen).toHaveBeenCalledTimes(2);
  });

  it('ignores open triggers while the document is prerendering', () => {
    Object.defineProperty(document, 'prerendering', {
      configurable: true,
      value: true,
    });
    const onOpen = vi.fn();
    const unbind = bindChatwootOpenTriggers(onOpen);

    const openBtn = document.createElement('button');
    openBtn.setAttribute('data-chatwoot-open', '');
    document.body.appendChild(openBtn);

    openBtn.click();
    requestChatwootOpen();
    expect(onOpen).not.toHaveBeenCalled();

    unbind();
  });
});
