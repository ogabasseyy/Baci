export function buildFramedFormSubmitSnippet(): string {
  return `
function readTrustedElemAttr(el, attrName, propName) {
  if (!el) return null;
  if (typeof CALL_ELEM_GET_ATTR === 'function' && CALL_ELEM_GET_ATTR) {
    try { return CALL_ELEM_GET_ATTR(el, attrName); } catch { if (ELEM_PROTO) return null; }
  }
  return !ELEM_PROTO ? readDomStringAttr(el, attrName, propName) : null;
}

function readTrustedElemTag(el) {
  if (!el || typeof el !== 'object') return '';
  const raw =
    typeof readTrustedProp === 'function'
      ? readTrustedProp(GET_ELEM_TAG_NAME, ELEM_PROTO, el, 'tagName')
      : el.tagName;
  return typeof raw === 'string' ? raw.toUpperCase() : '';
}

function resolveEffectiveFormMethod(form, submitter) {
  const subMethod = submitter ? readTrustedElemAttr(submitter, 'formmethod', 'formMethod') : null;
  const rawMethod = subMethod !== null ? subMethod : readTrustedElemAttr(form, 'method', 'method');
  const norm = typeof rawMethod === 'string' ? rawMethod.trim().toLowerCase() : '';
  // HTML5 invalid/missing value default for method/formmethod is GET; only explicit 'post' and 'dialog' differ
  return norm === 'post' || norm === 'dialog' ? norm : 'get';
}

function serializeFramedGetFormParams(form, submitter) {
  const params = new URLSearchParams();
  if (typeof FormData === 'function' && typeof Element !== 'undefined' && form instanceof Element) {
    try {
      const fd = submitter ? new FormData(form, submitter) : new FormData(form);
      fd.forEach((val, key) => {
        if (typeof val === 'string') params.append(key, val);
        else if (val && typeof val === 'object' && typeof val.name === 'string') params.append(key, val.name);
      });
      return params;
    } catch {}
  }
  const rawElems = form && form.elements && typeof form.elements.length === 'number' ? Array.from(form.elements) : [];
  let includedSubmitter = false;
  for (let i = 0; i < rawElems.length; i++) {
    const el = rawElems[i];
    if (!el || el.disabled) continue;
    let anc = el.parentElement || el.parentNode || null;
    let inDisabledFieldset = false;
    while (anc && anc !== form) {
      if (readTrustedElemTag(anc) === 'FIELDSET' && anc.disabled) {
        const leg = typeof anc.querySelector === 'function' ? anc.querySelector('legend') : null;
        if (!leg || typeof leg.contains !== 'function' || !leg.contains(el)) {
          inDisabledFieldset = true;
          break;
        }
      }
      anc = anc.parentElement || anc.parentNode || null;
    }
    if (inDisabledFieldset) continue;
    const tag = readTrustedElemTag(el);
    const rawType = readTrustedElemAttr(el, 'type', 'type');
    const type = typeof rawType === 'string' ? rawType.trim().toLowerCase() : '';
    const isButtonLike =
      tag === 'BUTTON' ||
      (tag === 'INPUT' && (type === 'submit' || type === 'button' || type === 'reset' || type === 'image'));
    if (isButtonLike) {
      if (el !== submitter) continue;
      includedSubmitter = true;
    }
    if (tag === 'INPUT' && (type === 'checkbox' || type === 'radio') && !el.checked) continue;
    const name = readTrustedElemAttr(el, 'name', 'name');
    if (typeof name !== 'string' || name.length === 0) continue;
    if (tag === 'SELECT' && el.multiple && el.options && typeof el.options.length === 'number') {
      for (let j = 0; j < el.options.length; j++) {
        const opt = el.options[j];
        if (opt && opt.selected && !opt.disabled) {
          params.append(name, typeof opt.value === 'string' ? opt.value : String(opt.value ?? ''));
        }
      }
      continue;
    }
    const val = el.value !== undefined && el.value !== null ? String(el.value) : '';
    params.append(name, val);
  }
  if (submitter && !includedSubmitter && !submitter.disabled) {
    const subName = readTrustedElemAttr(submitter, 'name', 'name');
    if (typeof subName === 'string' && subName.length > 0) {
      const subVal = submitter.value !== undefined && submitter.value !== null ? String(submitter.value) : '';
      params.append(subName, subVal);
    }
  }
  return params;
}

const wrappedOwnSubmitFns = typeof WeakSet === 'function' ? new WeakSet() : null;
function wrapOwnOnSubmitIfPresent(targetObj, onReturnFalse) {
  if (!targetObj || (typeof targetObj !== 'object' && typeof targetObj !== 'function')) return;
  const desc = Object.getOwnPropertyDescriptor(targetObj, 'onsubmit');
  if (!desc || !desc.configurable || typeof desc.value !== 'function') return;
  const origFn = desc.value;
  if (wrappedOwnSubmitFns && wrappedOwnSubmitFns.has(origFn)) return;
  const wrappedFn = function wrappedOwnOnSubmit(ev) {
    const ret = origFn.call(this, ev);
    if (ret === false && ev) onReturnFalse(ev);
    return ret;
  };
  if (wrappedOwnSubmitFns) wrappedOwnSubmitFns.add(wrappedFn);
  try {
    Object.defineProperty(targetObj, 'onsubmit', {
      configurable: true,
      writable: Boolean(desc.writable),
      enumerable: Boolean(desc.enumerable),
      value: wrappedFn,
    });
  } catch {}
}

function createFramedFormSubmitHandler(deps) {
  const {
    isFramed = true,
    seenSubmits,
    isEventCanceledByMerchant,
    getBaseHref,
    isStorefrontCanonicalOrigin,
    commerce,
    scrollHashById,
  } = deps;
  const resolveEventForm = (event) => {
    const t = event?.target;
    return readTrustedElemTag(t) === 'FORM' ? t : null;
  };
  const prepareSubmitAction = (event, form) => {
    const initialSubmitter = event.submitter || null;
    const initialMethod = resolveEffectiveFormMethod(form, initialSubmitter);
    if (initialMethod === 'dialog') {
      return null;
    }
    let inlineReturnedFalse = false;
    const markInlineCanceled = (ev) => {
      if (ev === event) inlineReturnedFalse = true;
      if (typeof recordEffectiveMerchantCancel === 'function') recordEffectiveMerchantCancel(ev);
    };
    wrapOwnOnSubmitIfPresent(form, markInlineCanceled);
    if (typeof document !== 'undefined') wrapOwnOnSubmitIfPresent(document, markInlineCanceled);
    if (typeof window !== 'undefined') wrapOwnOnSubmitIfPresent(window, markInlineCanceled);
    if (typeof cancelNavigationEvent === 'function') cancelNavigationEvent(event);
    else if (typeof event.preventDefault === 'function') event.preventDefault();
    if (!EVENT_PROTO && typeof event.preventDefault === 'function' && typeof recordEffectiveMerchantCancel === 'function') {
      const origPrevent = event.preventDefault.bind(event);
      event.preventDefault = () => {
        inlineReturnedFalse = true;
        recordEffectiveMerchantCancel(event);
        return origPrevent();
      };
    }
    let standaloneBlankReservation = null;
    if (!isFramed && initialMethod === 'get' && typeof reserveAuthorizedStandaloneWindow === 'function') {
      const initSubTarget = initialSubmitter ? readTrustedElemAttr(initialSubmitter, 'formtarget', 'formTarget') : null;
      const initRawTarget = initSubTarget !== null ? initSubTarget : readTrustedElemAttr(form, 'target', 'target');
      if (typeof initRawTarget === 'string' && initRawTarget.trim().toLowerCase() === '_blank') {
        try {
          const initBase = getBaseHref();
          const initSubAct = initialSubmitter ? readTrustedElemAttr(initialSubmitter, 'formaction', 'formAction') : null;
          const initAct = initSubAct !== null ? initSubAct : readTrustedElemAttr(form, 'action', 'action');
          const initTrim = typeof initAct === 'string' ? initAct.trim() : '';
          const initUrl = new URL(initTrim.length > 0 ? initTrim : initBase, initBase);
          if (
            isStorefrontCanonicalOrigin(initUrl.origin, new URL(initBase).origin) &&
            typeof resolveAllowedStandaloneHref === 'function' &&
            resolveAllowedStandaloneHref(initUrl.pathname, initUrl.origin, null, initBase)
          ) {
            standaloneBlankReservation = reserveAuthorizedStandaloneWindow();
          }
        } catch {}
      }
    }
    const releaseUnclaimedBlankReservation = () => {
      if (standaloneBlankReservation) {
        if (typeof activeLinkReservation !== 'undefined' && activeLinkReservation === standaloneBlankReservation) {
          activeLinkReservation = null;
        }
        if (!standaloneBlankReservation.claimed && standaloneBlankReservation.win && typeof closeReservedStandaloneWindow === 'function') {
          closeReservedStandaloneWindow(standaloneBlankReservation.win);
        }
        standaloneBlankReservation = null;
      }
    };

    return () => {
      try {
        if (inlineReturnedFalse || isEventCanceledByMerchant(event)) return;
        const submitter = event.submitter || initialSubmitter;
        if (resolveEffectiveFormMethod(form, submitter) !== 'get') return;
        const subTarget = submitter ? readTrustedElemAttr(submitter, 'formtarget', 'formTarget') : null;
        const rawTarget = subTarget !== null ? subTarget : readTrustedElemAttr(form, 'target', 'target');
        const normTarget = typeof rawTarget === 'string' ? rawTarget.trim().toLowerCase() : '';
        if (normTarget.length > 0 && normTarget !== '_self' && normTarget !== '_blank') {
          return;
        }
        const wantsNewTab = normTarget === '_blank';
        const subAction = submitter ? readTrustedElemAttr(submitter, 'formaction', 'formAction') : null;
        const rawAction = subAction !== null ? subAction : readTrustedElemAttr(form, 'action', 'action');
        const baseHrefSnapshot = getBaseHref();
        const baseOrigin = new URL(baseHrefSnapshot).origin;
        const trimmedAction = typeof rawAction === 'string' ? rawAction.trim() : '';
        const parsed = new URL(trimmedAction.length > 0 ? trimmedAction : baseHrefSnapshot, baseHrefSnapshot);
        if (!isStorefrontCanonicalOrigin(parsed.origin, baseOrigin)) return;
        const rawBeforeSuffix = trimmedAction.split(/[?#]/)[0] || '';
        if (
          trimmedAction.includes('\\\\') ||
          (rawBeforeSuffix.startsWith('/') && rawBeforeSuffix.includes('//')) ||
          rawBeforeSuffix.includes('%') ||
          /[%\\\\]/.test(parsed.pathname) ||
          parsed.pathname.includes('//')
        ) {
          return;
        }
        const qs = serializeFramedGetFormParams(form, submitter).toString();
        const searchPart = qs.length > 0 ? '?' + qs : '';
        const safeHash =
          parsed.hash &&
          parsed.hash !== '#' &&
          !/%(?![0-9A-Fa-f]{2})/.test(parsed.hash) &&
          /^#[A-Za-z0-9._~:@!$&'()*+,;=%/-]+$/.test(parsed.hash)
            ? parsed.hash
            : '';
        const dest = parsed.pathname + searchPart + safeHash;
        if (parsed.pathname === '/checkout' || parsed.pathname.startsWith('/checkout/')) {
          if (isFramed) {
            void commerce.checkout.open();
          } else if (wantsNewTab && typeof openAuthorizedStandaloneWindow === 'function') {
            openAuthorizedStandaloneWindow(dest);
          } else if (typeof dispatchAuthorizedStandaloneLocationAssign === 'function') {
            dispatchAuthorizedStandaloneLocationAssign(dest);
          }
          return;
        }
        const scrollTarget = () => scrollHashById(parsed.hash);
        if (wantsNewTab) {
          void Promise.resolve(commerce.navigation.open(dest))
            .then((res) => {
              const fallbackSameFrame =
                isFramed &&
                res &&
                ((res.status === 'ok' && res.value && res.value.presented === false) ||
                  (res.status === 'error' && res.code === 'INVALID_REQUEST' && Boolean(searchPart || parsed.hash)));
              if (fallbackSameFrame) {
                void Promise.resolve(commerce.navigation.go(dest)).then((goRes) => {
                  if (goRes && goRes.status === 'ok' && parsed.hash && typeof setTimeout === 'function') {
                    setTimeout(scrollTarget, 0);
                  }
                });
              }
            })
            .finally(releaseUnclaimedBlankReservation);
          return;
        }
        void Promise.resolve(commerce.navigation.go(dest)).then((goRes) => {
          if (goRes && goRes.status === 'ok' && parsed.hash && typeof setTimeout === 'function') {
            setTimeout(scrollTarget, 0);
          }
        });
      } catch {} finally {
        releaseUnclaimedBlankReservation();
      }
    };
  };

  return {
    handleCaptureSubmit(event) {
      if (!event || isEventCanceledByMerchant(event)) return;
      if (seenSubmits && typeof event === 'object') {
        if (seenSubmits.has(event)) return;
        seenSubmits.add(event);
      }
      const form = resolveEventForm(event);
      if (!form) return;
      const runAction = prepareSubmitAction(event, form);
      if (!runAction) return;
      if (typeof schedulePostDispatchTask === 'function') schedulePostDispatchTask(runAction);
      else runAction();
    },
    handleBubbleSubmit(event) {
      if (!event || isEventCanceledByMerchant(event)) return;
      if (seenSubmits && typeof event === 'object') {
        if (seenSubmits.has(event)) return;
        seenSubmits.add(event);
      }
      const form = resolveEventForm(event);
      if (!form) return;
      const runAction = prepareSubmitAction(event, form);
      if (runAction) runAction();
    },
  };
}
`;
}
