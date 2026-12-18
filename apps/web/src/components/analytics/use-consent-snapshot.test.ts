import { act, renderHook } from '@testing-library/react';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { useConsentSnapshot } from './use-consent-snapshot';

describe('useConsentSnapshot', () => {
  it('defaults to denied during server rendering even when the client snapshot would allow it', () => {
    function Probe() {
      const allowed = useConsentSnapshot(() => true);
      return createElement('span', null, String(allowed));
    }

    expect(renderToStaticMarkup(createElement(Probe))).toBe(
      '<span>false</span>'
    );
  });

  it('re-reads snapshots on cookie-consent-updated and relevant storage events', () => {
    let allowed = false;
    const { result, unmount } = renderHook(() =>
      useConsentSnapshot(() => allowed)
    );

    expect(result.current).toBe(false);

    act(() => {
      allowed = true;
      window.dispatchEvent(new Event('cookie-consent-updated'));
    });
    expect(result.current).toBe(true);

    act(() => {
      allowed = false;
      window.dispatchEvent(
        new StorageEvent('storage', { key: 'unrelated-key' })
      );
    });
    expect(result.current).toBe(true);

    act(() => {
      window.dispatchEvent(
        new StorageEvent('storage', { key: 'baci-cookie-consent' })
      );
    });
    expect(result.current).toBe(false);

    act(() => {
      allowed = true;
      window.dispatchEvent(new StorageEvent('storage', { key: null }));
    });
    expect(result.current).toBe(true);

    unmount();
  });
});
