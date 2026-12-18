'use client';

import type React from 'react';
import { startTransition, useEffect, useRef, useState } from 'react';
import { armDeferredPostLcpTriggers } from './deferred-post-lcp-triggers';

export interface DeferredActivationOptions {
  timeoutMs?: number;
  enabled?: boolean;
  activateOnIdle?: boolean;
  activateOnInteraction?: boolean;
  activateOnScroll?: boolean;
  /** Immediately activates when true (e.g. when cart drawer opens). */
  activateImmediately?: boolean;
  /** Delays arming timeoutMs and viewportTargetRef until LCP settles. */
  deferTimeoutUntilLcp?: boolean;
  deferInteractionActivationUntilNextPaint?: boolean;
  /**
   * When true, touch pointer gestures (`pointerType === 'touch'`, `touchstart`,
   * and the synthesized `focusin` that mobile browsers dispatch on a tapped
   * control) do not activate the feature, while fine-pointer (`mouse`/`pen`)
   * and keyboard interactions still do.
   */
  ignoreTouchInteraction?: boolean;
  /**
   * Scopes interaction activation to a specific element. When set, pointer,
   * keyboard, and `focusin` (tab-entry) activity inside this element activates
   * the feature. When omitted — or if the ref is still null when listeners
   * attach — listeners fail open to `window`, the historical default for
   * existing callers.
   */
  interactionTargetRef?: React.RefObject<HTMLElement | null>;
  /** Optional element observed with IntersectionObserver to activate on approach. */
  viewportTargetRef?: React.RefObject<HTMLElement | null>;
  viewportRootMargin?: string;
  /** Called when activation is triggered by user interaction or scroll. */
  onInteractionActivate?: () => void;
}

export function useDeferredActivation({
  timeoutMs = 2000,
  enabled = true,
  activateOnIdle = true,
  activateOnInteraction = true,
  activateOnScroll = false,
  activateImmediately = false,
  deferTimeoutUntilLcp = false,
  deferInteractionActivationUntilNextPaint = false,
  ignoreTouchInteraction = false,
  interactionTargetRef,
  viewportTargetRef,
  viewportRootMargin = '400px 0px',
  onInteractionActivate,
}: DeferredActivationOptions) {
  const [isActivated, setIsActivated] = useState(false);
  const onInteractionActivateRef = useRef(onInteractionActivate);

  useEffect(() => {
    onInteractionActivateRef.current = onInteractionActivate;
  }, [onInteractionActivate]);

  // Reset activation inline during render when the feature gets disabled, so
  // a disabled feature never paints a stale activated frame.
  // https://react.dev/learn/you-might-not-need-an-effect#adjusting-some-state-when-a-prop-changes
  const [prevEnabled, setPrevEnabled] = useState(enabled);
  if (enabled !== prevEnabled) {
    setPrevEnabled(enabled);
    if (!enabled) {
      setIsActivated(false);
    }
  }
  if (activateImmediately && enabled && !isActivated) {
    setIsActivated(true);
  }

  useEffect(() => {
    if (!enabled || isActivated) {
      return;
    }

    let cancelled = false;
    let idleCallbackId: number | undefined;
    let interactionFrameId: number | undefined;
    let interactionTimeoutId: number | undefined;
    let interactionActivationScheduled = false;
    let loadListenerAttached = false;
    let lastPointerWasTouch = false;
    let touchResetTimeoutId: number | undefined;
    let interactionListenerTarget: HTMLElement | Window | undefined;

    const markTouchInteraction = () => {
      lastPointerWasTouch = true;
      if (touchResetTimeoutId !== undefined) {
        window.clearTimeout(touchResetTimeoutId);
        touchResetTimeoutId = undefined;
      }
    };
    const scheduleTouchReset = (delayMs = 500) => {
      if (touchResetTimeoutId !== undefined) {
        window.clearTimeout(touchResetTimeoutId);
      }
      touchResetTimeoutId = window.setTimeout(() => {
        touchResetTimeoutId = undefined;
        lastPointerWasTouch = false;
      }, delayMs);
    };

    const activate = () => {
      if (!cancelled) {
        setIsActivated(true);
      }
    };
    const activateAsTransition = () => {
      if (cancelled) {
        return;
      }

      startTransition(() => {
        if (!cancelled) {
          setIsActivated(true);
        }
      });
    };
    const schedulePostPaintInteractionActivation = () => {
      if (cancelled || interactionActivationScheduled) {
        return;
      }

      interactionActivationScheduled = true;

      const activateAfterPaint = () => {
        if (cancelled) {
          return;
        }

        interactionFrameId = undefined;
        interactionTimeoutId = window.setTimeout(() => {
          interactionTimeoutId = undefined;
          activateAsTransition();
        }, 0);
      };

      if (typeof window.requestAnimationFrame === 'function') {
        interactionFrameId = window.requestAnimationFrame(activateAfterPaint);
        return;
      }

      interactionTimeoutId = window.setTimeout(() => {
        interactionTimeoutId = undefined;
        activateAsTransition();
      }, 0);
    };
    const removeInteractionListeners = () => {
      if (activateOnScroll) {
        window.removeEventListener('scroll', handleScroll);
      }
      if (!interactionListenerTarget) return;
      interactionListenerTarget.removeEventListener('touchstart', handleTouchStart);
      interactionListenerTarget.removeEventListener('touchend', handleTouchEnd);
      interactionListenerTarget.removeEventListener('touchcancel', handleTouchEnd);
      interactionListenerTarget.removeEventListener('pointerdown', handlePointerDown);
      interactionListenerTarget.removeEventListener('keydown', handleKeyDown);
      interactionListenerTarget.removeEventListener('focusin', handleFocusIn);
    };
    const handleInteraction = () => {
      removeInteractionListeners();
      onInteractionActivateRef.current?.();
      if (deferInteractionActivationUntilNextPaint) {
        schedulePostPaintInteractionActivation();
        return;
      }
      activate();
    };
    const handleScroll = () => {
      handleInteraction();
    };
    const handleTouchStart = () => {
      markTouchInteraction();
    };
    const handleTouchEnd = () => {
      scheduleTouchReset(500);
    };
    const handlePointerDown = (event: Event) => {
      const pointerType =
        typeof PointerEvent !== 'undefined' && event instanceof PointerEvent
          ? event.pointerType
          : undefined;
      if (pointerType === 'touch') {
        markTouchInteraction();
        scheduleTouchReset(500);
        if (ignoreTouchInteraction) return;
      } else if (pointerType === 'mouse' || pointerType === 'pen') {
        lastPointerWasTouch = false;
      }

      if (ignoreTouchInteraction && lastPointerWasTouch) return;
      handleInteraction();
    };
    const handleKeyDown = () => {
      lastPointerWasTouch = false;
      handleInteraction();
    };
    const handleFocusIn = () => {
      if (ignoreTouchInteraction && lastPointerWasTouch) return;
      handleInteraction();
    };

    const scheduleIdleActivation = () => {
      if (cancelled || !activateOnIdle || idleCallbackId !== undefined) return;
      if (typeof window.requestIdleCallback === 'function') {
        idleCallbackId = window.requestIdleCallback(activate, {
          timeout: timeoutMs || 1000,
        });
        return;
      }
      idleCallbackId = window.setTimeout(activate, 0);
    };

    const handleWindowLoad = () => {
      window.removeEventListener('load', handleWindowLoad);
      loadListenerAttached = false;
      scheduleIdleActivation();
    };

    const disarmPostLcpTriggers = armDeferredPostLcpTriggers({
      timeoutMs,
      deferTimeoutUntilLcp,
      viewportTargetRef,
      viewportRootMargin,
      onActivate: activate,
    });

    if (activateOnIdle) {
      if (document.readyState === 'complete') {
        scheduleIdleActivation();
      } else {
        loadListenerAttached = true;
        window.addEventListener('load', handleWindowLoad, { once: true });
      }
    }

    if (activateOnInteraction) {
      interactionListenerTarget = interactionTargetRef?.current ?? window;
      if (ignoreTouchInteraction) {
        interactionListenerTarget.addEventListener('touchstart', handleTouchStart, { passive: true });
        interactionListenerTarget.addEventListener('touchend', handleTouchEnd, { passive: true });
        interactionListenerTarget.addEventListener('touchcancel', handleTouchEnd, { passive: true });
      }
      interactionListenerTarget.addEventListener('pointerdown', handlePointerDown, { passive: true });
      interactionListenerTarget.addEventListener('keydown', handleKeyDown);
      if (interactionListenerTarget !== window) {
        interactionListenerTarget.addEventListener('focusin', handleFocusIn);
      }
    }

    if (activateOnScroll) {
      window.addEventListener('scroll', handleScroll, {
        once: true,
        passive: true,
      });
    }

    return () => {
      cancelled = true;
      disarmPostLcpTriggers();
      if (idleCallbackId !== undefined) {
        if (typeof window.cancelIdleCallback === 'function') {
          window.cancelIdleCallback(idleCallbackId);
        } else {
          window.clearTimeout(idleCallbackId);
        }
      }
      if (interactionFrameId !== undefined) window.cancelAnimationFrame(interactionFrameId);
      if (interactionTimeoutId !== undefined) window.clearTimeout(interactionTimeoutId);
      if (touchResetTimeoutId !== undefined) window.clearTimeout(touchResetTimeoutId);
      if (loadListenerAttached) window.removeEventListener('load', handleWindowLoad);
      removeInteractionListeners();
    };
  }, [
    activateOnIdle,
    activateOnInteraction,
    activateOnScroll,
    deferInteractionActivationUntilNextPaint,
    deferTimeoutUntilLcp,
    enabled,
    ignoreTouchInteraction,
    interactionTargetRef,
    isActivated,
    timeoutMs,
    viewportRootMargin,
    viewportTargetRef,
  ]);

  return isActivated;
}
