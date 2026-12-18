import vm from 'node:vm';
import { describe, expect, it } from 'vitest';
import { buildRuntimeEventIntrinsicsSnippet } from './runtime-event-intrinsics';

describe('runtime-event-intrinsics', () => {
  it('reads listener options once, rolls back failed registrations, tracks native inline getter clearing, and isolates passive vs active/onclick vetoes', () => {
    const ctx: {
      runSuite?: () => {
        dupFires: number;
        afterFlipCaptureRemoveFires: number;
        afterFailedOnceRetryRemovable: boolean;
        afterAbortedOnceSignalRemovable: boolean;
        boxedStringTypeRemovable: boolean;
        clearedAttrGetterNull: boolean;
        passiveAfterStopVetoed: boolean;
        activeAfterPassiveVetoed: boolean;
        nestedClickInPassiveVetoed: boolean;
        onclickStopReturnFalseVetoed: boolean;
        onclickStopOnlyVetoed: boolean;
        returnValueZeroVetoed: boolean;
      };
      [key: string]: unknown;
    } = {
      window: { open: () => ({}) },
      URL,
      MessageChannel,
      MessagePort,
    };

    vm.runInNewContext(
      `
let nativePassiveEv = null;
class LocalEvent {
  #cancelable;
  #canceled = false;
  #type;
  constructor(type, init) {
    this.#type = type;
    this.#cancelable = !!(init && init.cancelable);
  }
  get type() { return this.#type; }
  get cancelable() { return this.#cancelable; }
  get defaultPrevented() { return this.#canceled; }
  get returnValue() { return !this.#canceled; }
  set returnValue(v) { if (!v && this.#cancelable && nativePassiveEv !== this) this.#canceled = true; }
  markNativeCanceledDirectly() { if (this.#cancelable) this.#canceled = true; }
  stopPropagation() {}
  preventDefault() { if (this.#cancelable && nativePassiveEv !== this) this.#canceled = true; }
}
class LocalAbortSignal {
  #aborted = false;
  get aborted() { return this.#aborted; }
  markAbortedWithoutEvent() { this.#aborted = true; }
}
class LocalEventTarget {
  #listeners = [];
  addEventListener(type, fn, opts) {
    if (opts && typeof opts === 'object' && opts.signal === 'INVALID_SIGNAL') {
      throw new TypeError('Invalid AbortSignal');
    }
    const sig = opts && typeof opts === 'object' ? opts.signal : null;
    if (sig && sig.aborted) return;
    const cap = typeof opts === 'boolean' ? opts : !!(opts && opts.capture);
    const passive = !!(opts && typeof opts === 'object' && opts.passive);
    if (this.#listeners.some((l) => l.type === type && l.fn === fn && l.cap === cap)) return;
    this.#listeners.push({ type, fn, cap, passive, sig });
  }
  removeEventListener(type, fn, opts) {
    const cap = typeof opts === 'boolean' ? opts : !!(opts && opts.capture);
    this.#listeners = this.#listeners.filter((l) => !(l.type === type && l.fn === fn && l.cap === cap));
  }
  dispatchEvent(ev) {
    this.#listeners = this.#listeners.filter((l) => !(l.sig && l.sig.aborted));
    for (const l of [...this.#listeners]) {
      if (l.type !== ev.type) continue;
      const prev = nativePassiveEv;
      if (l.passive) nativePassiveEv = ev;
      try { l.fn.call(this, ev); } finally { nativePassiveEv = prev; }
    }
    return !ev.defaultPrevented;
  }
}
class LocalHTMLElement extends LocalEventTarget {
  #onclick = null;
  get onclick() { return this.#onclick; }
  set onclick(fn) { this.#onclick = fn; }
  clearNativeOnClick() { this.#onclick = null; }
  triggerInlineClick(ev) {
    if (typeof this.#onclick === 'function') {
      const r = this.#onclick.call(this, ev);
      if (r === false) ev.markNativeCanceledDirectly();
    }
  }
}
globalThis.Event = LocalEvent;
globalThis.AbortSignal = LocalAbortSignal;
globalThis.EventTarget = LocalEventTarget;
globalThis.HTMLElement = LocalHTMLElement;
${buildRuntimeEventIntrinsicsSnippet()}
lockDomBoundaryIntrinsics();

globalThis.runSuite = () => {
  // 1. Canonical listener identity + single-read capture getter
  const dupTarget = new LocalEventTarget();
  let dupFires = 0;
  let capReads = 0;
  const cb = () => { dupFires += 1; };
  const flipOpts = {};
  Object.defineProperty(flipOpts, 'capture', { get: () => { capReads += 1; return capReads > 1; } });
  dupTarget.addEventListener('click', cb, flipOpts);
  dupTarget.addEventListener('click', cb, { passive: true });
  dupTarget.dispatchEvent(new LocalEvent('click', { cancelable: true }));
  dupTarget.removeEventListener('click', cb, false);
  const beforeRemove = dupFires;
  dupTarget.dispatchEvent(new LocalEvent('click', { cancelable: true }));
  const afterFlipCaptureRemoveFires = dupFires - beforeRemove;

  // 2. Failed native registration or silent AbortSignal abort with once:true does not poison later valid registration; boxed String type works
  const retryTarget = new LocalEventTarget();
  let retryFires = 0;
  const retryCb = () => { retryFires += 1; };
  try { retryTarget.addEventListener('click', retryCb, { once: true, signal: 'INVALID_SIGNAL' }); } catch {}
  retryTarget.addEventListener('click', retryCb);
  retryTarget.dispatchEvent(new LocalEvent('click', { cancelable: true }));
  retryTarget.removeEventListener('click', retryCb);
  retryTarget.dispatchEvent(new LocalEvent('click', { cancelable: true }));
  const afterFailedOnceRetryRemovable = retryFires === 1;

  const sigTarget = new LocalEventTarget();
  let sigFires = 0;
  const sigCb = () => { sigFires += 1; };
  const sig = new LocalAbortSignal();
  sigTarget.addEventListener('click', sigCb, { once: true, signal: sig });
  sig.markAbortedWithoutEvent();
  sigTarget.addEventListener('click', sigCb);
  sigTarget.dispatchEvent(new LocalEvent('click', { cancelable: true }));
  sigTarget.removeEventListener('click', sigCb);
  sigTarget.dispatchEvent(new LocalEvent('click', { cancelable: true }));
  const afterAbortedOnceSignalRemovable = sigFires === 1;

  const boxedTarget = new LocalEventTarget();
  let boxedFires = 0;
  const boxedCb = () => { boxedFires += 1; };
  boxedTarget.addEventListener(new String('change'), boxedCb);
  boxedTarget.dispatchEvent(new LocalEvent('change', { cancelable: true }));
  boxedTarget.removeEventListener('change', boxedCb);
  boxedTarget.dispatchEvent(new LocalEvent('change', { cancelable: true }));
  const boxedStringTypeRemovable = boxedFires === 1;

  // 3. Inline handler getter reflects cleared native handler; return false sets native flag directly without calling patched preventDefault()
  const anchorFalse = new LocalHTMLElement();
  anchorFalse.onclick = (e) => { e.stopPropagation(); return false; };
  const evFalse = new LocalEvent('click', { cancelable: true });
  cancelNavigationEvent(evFalse);
  anchorFalse.triggerInlineClick(evFalse);
  anchorFalse.clearNativeOnClick();
  const clearedAttrGetterNull = anchorFalse.onclick === null;

  const anchorStopOnly = new LocalHTMLElement();
  anchorStopOnly.onclick = (e) => { e.stopPropagation(); };
  const evStopOnly = new LocalEvent('click', { cancelable: true });
  cancelNavigationEvent(evStopOnly);
  anchorStopOnly.triggerInlineClick(evStopOnly);

  // 4. Passive vs active + nested click
  const passiveTarget = new LocalEventTarget();
  const evSuppressed = new LocalEvent('click', { cancelable: true });
  cancelNavigationEvent(evSuppressed);
  passiveTarget.addEventListener('click', (e) => { e.preventDefault(); }, { passive: true });
  passiveTarget.dispatchEvent(evSuppressed);
  const passiveAfterStopVetoed = wasMerchantPrevented(evSuppressed);
  passiveTarget.addEventListener('click', (e) => { e.preventDefault(); });
  passiveTarget.dispatchEvent(evSuppressed);
  const activeAfterPassiveVetoed = wasMerchantPrevented(evSuppressed);

  const scrollTarget = new LocalEventTarget();
  const innerTarget = new LocalEventTarget();
  innerTarget.addEventListener('click', (e) => { e.preventDefault(); });
  let nestedClickInPassiveVetoed = false;
  scrollTarget.addEventListener('scroll', (se) => {
    se.preventDefault();
    const inner = new LocalEvent('click', { cancelable: true });
    cancelNavigationEvent(inner);
    innerTarget.dispatchEvent(inner);
    nestedClickInPassiveVetoed = wasMerchantPrevented(inner);
  }, { passive: true });
  scrollTarget.dispatchEvent(new LocalEvent('scroll', { cancelable: true }));

  const evRv = new LocalEvent('click', { cancelable: true });
  evRv.returnValue = 0;

  return {
    dupFires,
    afterFlipCaptureRemoveFires,
    afterFailedOnceRetryRemovable,
    afterAbortedOnceSignalRemovable,
    boxedStringTypeRemovable,
    clearedAttrGetterNull,
    passiveAfterStopVetoed,
    activeAfterPassiveVetoed,
    nestedClickInPassiveVetoed,
    onclickStopReturnFalseVetoed: wasMerchantPrevented(evFalse),
    onclickStopOnlyVetoed: wasMerchantPrevented(evStopOnly),
    returnValueZeroVetoed: wasMerchantPrevented(evRv),
  };
};
`,
      ctx
    );

    if (typeof ctx.runSuite !== 'function') {
      throw new Error('Expected runSuite');
    }
    expect(ctx.runSuite()).toEqual({
      dupFires: 1,
      afterFlipCaptureRemoveFires: 0,
      afterFailedOnceRetryRemovable: true,
      afterAbortedOnceSignalRemovable: true,
      boxedStringTypeRemovable: true,
      clearedAttrGetterNull: true,
      passiveAfterStopVetoed: false,
      activeAfterPassiveVetoed: true,
      nestedClickInPassiveVetoed: true,
      onclickStopReturnFalseVetoed: true,
      onclickStopOnlyVetoed: false,
      returnValueZeroVetoed: true,
    });
  });
});
