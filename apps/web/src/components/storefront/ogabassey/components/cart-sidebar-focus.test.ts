import { renderHook } from '@testing-library/react';
import type { KeyboardEvent } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useCartSidebarFocus } from './cart-sidebar-focus';

interface HookProps {
  hasNestedDialog: boolean;
  isOpen: boolean;
  onClose: () => void;
}

function createKeyboardEvent(
  panel: HTMLDivElement,
  overrides: Partial<{
    defaultPrevented: boolean;
    key: string;
    shiftKey: boolean;
  }> = {}
) {
  const preventDefault = vi.fn();
  const stopPropagation = vi.fn();
  const event = {
    currentTarget: panel,
    defaultPrevented: overrides.defaultPrevented ?? false,
    key: overrides.key ?? 'Tab',
    preventDefault,
    shiftKey: overrides.shiftKey ?? false,
    stopPropagation,
  } as unknown as KeyboardEvent<HTMLDivElement>;
  return { event, preventDefault, stopPropagation };
}

describe('useCartSidebarFocus', () => {
  let opener: HTMLButtonElement;
  let panel: HTMLDivElement;
  let closeBtn: HTMLButtonElement;
  let middleInput: HTMLInputElement;
  let checkoutBtn: HTMLButtonElement;

  beforeEach(() => {
    document.body.innerHTML = '';
    opener = document.createElement('button');
    opener.textContent = 'Open cart';
    document.body.appendChild(opener);
    opener.focus();

    panel = document.createElement('div');
    closeBtn = document.createElement('button');
    closeBtn.textContent = 'Close';
    middleInput = document.createElement('input');
    const disabledBtn = document.createElement('button');
    disabledBtn.disabled = true;
    const hiddenBtn = document.createElement('button');
    hiddenBtn.setAttribute('aria-hidden', 'true');
    const displayNoneBtn = document.createElement('button');
    displayNoneBtn.style.display = 'none';
    checkoutBtn = document.createElement('button');
    checkoutBtn.textContent = 'Checkout';

    panel.append(
      closeBtn,
      middleInput,
      disabledBtn,
      hiddenBtn,
      displayNoneBtn,
      checkoutBtn
    );
    document.body.appendChild(panel);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    document.body.innerHTML = '';
  });

  it('focuses closeRef on open and restores opener focus on close', () => {
    const onClose = vi.fn();
    const { rerender, result } = renderHook(
      (props: HookProps) =>
        useCartSidebarFocus(props.isOpen, props.hasNestedDialog, props.onClose),
      { initialProps: { hasNestedDialog: false, isOpen: false, onClose } }
    );

    result.current.panelRef.current = panel;
    result.current.closeRef.current = closeBtn;

    rerender({ hasNestedDialog: false, isOpen: true, onClose });
    expect(document.activeElement).toBe(closeBtn);

    result.current.lastDrawerFocus.current = middleInput;
    rerender({ hasNestedDialog: false, isOpen: false, onClose });
    expect(result.current.lastDrawerFocus.current).toBeNull();
    expect(document.activeElement).toBe(opener);
  });

  it('skips restoring focus if opener was disconnected from DOM', () => {
    const onClose = vi.fn();
    const { rerender, result } = renderHook(
      (props: HookProps) =>
        useCartSidebarFocus(props.isOpen, props.hasNestedDialog, props.onClose),
      { initialProps: { hasNestedDialog: false, isOpen: false, onClose } }
    );

    result.current.panelRef.current = panel;
    result.current.closeRef.current = closeBtn;

    rerender({ hasNestedDialog: false, isOpen: true, onClose });
    opener.remove();
    rerender({ hasNestedDialog: false, isOpen: false, onClose });
    expect(document.activeElement).toBe(closeBtn);
  });

  it('restores lastDrawerFocus via requestAnimationFrame when focus escaped panel', () => {
    const callbacks: FrameRequestCallback[] = [];
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => {
      callbacks.push(cb);
      return callbacks.length;
    });
    const cancelSpy = vi
      .spyOn(window, 'cancelAnimationFrame')
      .mockImplementation(() => {});

    const onClose = vi.fn();
    const { rerender, result, unmount } = renderHook(
      (props: HookProps) =>
        useCartSidebarFocus(props.isOpen, props.hasNestedDialog, props.onClose),
      { initialProps: { hasNestedDialog: false, isOpen: false, onClose } }
    );

    result.current.panelRef.current = panel;
    result.current.closeRef.current = closeBtn;
    result.current.lastDrawerFocus.current = middleInput;

    rerender({ hasNestedDialog: false, isOpen: true, onClose });
    opener.focus();
    for (const cb of callbacks) cb(0);
    expect(document.activeElement).toBe(middleInput);

    unmount();
    expect(cancelSpy).toHaveBeenCalled();
  });

  it('closes on Escape and traps Tab / Shift+Tab within visible enabled stops', () => {
    const onClose = vi.fn();
    const { result } = renderHook(() =>
      useCartSidebarFocus(true, false, onClose)
    );

    const escapeEvent = createKeyboardEvent(panel, { key: 'Escape' });
    result.current.handleKeyDown(escapeEvent.event);
    expect(escapeEvent.preventDefault).toHaveBeenCalled();
    expect(escapeEvent.stopPropagation).toHaveBeenCalled();
    expect(onClose).toHaveBeenCalledTimes(1);

    checkoutBtn.focus();
    const forwardWrap = createKeyboardEvent(panel, { key: 'Tab' });
    result.current.handleKeyDown(forwardWrap.event);
    expect(forwardWrap.preventDefault).toHaveBeenCalled();
    expect(document.activeElement).toBe(closeBtn);

    const backwardWrap = createKeyboardEvent(panel, {
      key: 'Tab',
      shiftKey: true,
    });
    result.current.handleKeyDown(backwardWrap.event);
    expect(backwardWrap.preventDefault).toHaveBeenCalled();
    expect(document.activeElement).toBe(checkoutBtn);

    middleInput.focus();
    const middleTab = createKeyboardEvent(panel, { key: 'Tab' });
    result.current.handleKeyDown(middleTab.event);
    expect(middleTab.preventDefault).not.toHaveBeenCalled();
  });

  it('ignores keyboard events when defaultPrevented or nested dialog is open', () => {
    const onClose = vi.fn();
    const { rerender, result } = renderHook(
      (props: HookProps) =>
        useCartSidebarFocus(props.isOpen, props.hasNestedDialog, props.onClose),
      { initialProps: { hasNestedDialog: false, isOpen: true, onClose } }
    );

    const prevented = createKeyboardEvent(panel, {
      defaultPrevented: true,
      key: 'Escape',
    });
    result.current.handleKeyDown(prevented.event);
    expect(onClose).not.toHaveBeenCalled();

    rerender({ hasNestedDialog: true, isOpen: true, onClose });
    const nestedEscape = createKeyboardEvent(panel, { key: 'Escape' });
    result.current.handleKeyDown(nestedEscape.event);
    expect(onClose).not.toHaveBeenCalled();
  });
});
