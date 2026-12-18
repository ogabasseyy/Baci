import { render } from '@testing-library/react';
import { createRef } from 'react';
import { describe, expect, it } from 'vitest';
import { CheckoutDeferredOpenerRestore } from './CheckoutDeferredOpenerRestore';

describe('CheckoutDeferredOpenerRestore', () => {
  it('restores opener focus on unmount when activeElement fell back to document.body', () => {
    const opener = document.createElement('button');
    document.body.append(opener);
    opener.focus();
    const openerRef = createRef<HTMLElement>();
    openerRef.current = opener;

    const { unmount } = render(
      <CheckoutDeferredOpenerRestore openerRef={openerRef}>
        <div role="dialog">Self-managed dialog</div>
      </CheckoutDeferredOpenerRestore>
    );

    opener.blur();
    expect(document.activeElement).toBe(document.body);

    unmount();
    expect(opener).toHaveFocus();
    opener.remove();
  });

  it('does not steal focus when another connected control already holds focus', () => {
    const opener = document.createElement('button');
    const nextControl = document.createElement('button');
    document.body.append(opener, nextControl);
    const openerRef = createRef<HTMLElement>();
    openerRef.current = opener;

    const { unmount } = render(
      <CheckoutDeferredOpenerRestore openerRef={openerRef}>
        <div role="dialog">Self-managed dialog</div>
      </CheckoutDeferredOpenerRestore>
    );

    nextControl.focus();
    unmount();
    expect(nextControl).toHaveFocus();
    opener.remove();
    nextControl.remove();
  });
});
