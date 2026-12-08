'use client';
import { renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/payments/oxygen/journey-events', () => ({
  trackOxygenJourney: vi.fn(),
}));

import { trackOxygenJourney } from '@/lib/payments/oxygen/journey-events';
import { useOxygenDialogLifecycle } from './use-oxygen-dialog-lifecycle';

describe('useOxygenDialogLifecycle', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('opens modal dialog and tracks opened/page_left lifecycle for non-embedded dialogs', () => {
    const showModal = vi.fn();
    const dialogEl = document.createElement('dialog');
    dialogEl.showModal = showModal;
    const dialog = { current: dialogEl };
    const stage = { current: 'loading' as const };

    const { unmount } = renderHook(() =>
      useOxygenDialogLifecycle({
        dialog,
        embedded: false,
        open: true,
        hostedOpen: false,
        orderId: 'ord-1',
        stage,
      })
    );

    expect(showModal).toHaveBeenCalledTimes(1);
    expect(document.body.style.overflow).toBe('hidden');
    expect(trackOxygenJourney).toHaveBeenCalledWith(
      'opened',
      'ord-1',
      'loading'
    );

    window.dispatchEvent(new Event('pagehide'));
    expect(trackOxygenJourney).toHaveBeenCalledWith(
      'page_left',
      'ord-1',
      'loading'
    );

    unmount();
    expect(document.body.style.overflow).toBe('');
  });

  it('focuses back button when hosted surface opens and restores prior focus on close', () => {
    const opener = document.createElement('button');
    document.body.appendChild(opener);
    opener.focus();

    const dialogEl = document.createElement('dialog');
    const backButton = document.createElement('button');
    backButton.setAttribute('aria-label', 'Back to application');
    const focusBack = vi.spyOn(backButton, 'focus');
    const focusOpener = vi.spyOn(opener, 'focus');
    dialogEl.appendChild(backButton);
    document.body.appendChild(dialogEl);

    const { rerender } = renderHook(
      ({ hostedOpen }: { hostedOpen: boolean }) =>
        useOxygenDialogLifecycle({
          dialog: { current: dialogEl },
          embedded: true,
          open: true,
          hostedOpen,
          orderId: 'ord-1',
          stage: { current: 'selfie' },
        }),
      { initialProps: { hostedOpen: true } }
    );

    expect(focusBack).toHaveBeenCalledTimes(1);

    rerender({ hostedOpen: false });
    expect(focusOpener).toHaveBeenCalledWith({ preventScroll: true });
    opener.remove();
    dialogEl.remove();
  });
});
