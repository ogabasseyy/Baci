export function buildStandaloneNavActionsSnippet(): string {
  return `
const NATIVE_LOCATION_ASSIGN =
  typeof window !== 'undefined' && typeof window.location?.assign === 'function'
    ? window.location.assign.bind(window.location)
    : null;
const NATIVE_WINDOW_OPEN =
  typeof window !== 'undefined' && typeof window.open === 'function'
    ? window.open.bind(window)
    : null;
const INITIAL_WINDOW_ORIGIN =
  typeof window !== 'undefined' && typeof window.location?.origin === 'string' ? window.location.origin : '';
let authorizedStandaloneNavHref = null;
let activeLinkReservation = null;

function commitReservedStandaloneWindow(win, safeHref) {
  if (!win) return;
  try {
    if (win.location && typeof win.location.replace === 'function') {
      win.location.replace(safeHref);
    } else if (win.location) {
      win.location.href = safeHref;
    }
  } catch {}
  try { win.opener = null; } catch {}
}

function closeReservedStandaloneWindow(win) {
  if (!win) return;
  try { if (typeof win.close === 'function') win.close(); } catch {}
}

function reserveAuthorizedStandaloneWindow() {
  if (!NATIVE_WINDOW_OPEN) return null;
  const reservation = { win: NATIVE_WINDOW_OPEN('about:blank', '_blank'), claimed: false };
  activeLinkReservation = reservation;
  return reservation;
}

function openAuthorizedStandaloneWindow(safeHref) {
  if (activeLinkReservation && !activeLinkReservation.claimed) {
    const claimedWin = activeLinkReservation.win;
    activeLinkReservation.claimed = true;
    activeLinkReservation = null;
    if (claimedWin) {
      let targetHref = safeHref;
      try {
        if (hasHttpOriginPrefix(INITIAL_WINDOW_ORIGIN)) {
          targetHref = readParsedUrlParts(safeHref, INITIAL_WINDOW_ORIGIN).href;
        }
      } catch {}
      commitReservedStandaloneWindow(claimedWin, targetHref);
      return claimedWin;
    }
  }
  if (!NATIVE_WINDOW_OPEN) return null;
  const win = NATIVE_WINDOW_OPEN(safeHref, '_blank');
  if (win) { try { win.opener = null; } catch {} }
  return win;
}

function dispatchAuthorizedStandaloneLocationAssign(safePath) {
  if (!NATIVE_LOCATION_ASSIGN) return;
  let targetHref = null;
  try {
    if (hasHttpOriginPrefix(INITIAL_WINDOW_ORIGIN)) targetHref = readParsedUrlParts(safePath, INITIAL_WINDOW_ORIGIN).href;
  } catch {}
  authorizedStandaloneNavHref = targetHref;
  try { NATIVE_LOCATION_ASSIGN(safePath); } finally { authorizedStandaloneNavHref = null; }
}

function dispatchAuthorizedStandaloneDownload(safeHref, downloadName) {
  if (typeof document === 'undefined' || !document) return;
  const dlAnchor = CALL_DOC_CREATE_ELEM
    ? CALL_DOC_CREATE_ELEM(document, 'a')
    : !DOC_PROTO && typeof document.createElement === 'function'
      ? document.createElement('a')
      : null;
  if (!dlAnchor) return;
  if (CALL_ELEM_SET_ATTR) {
    CALL_ELEM_SET_ATTR(dlAnchor, 'href', safeHref);
    CALL_ELEM_SET_ATTR(dlAnchor, 'download', downloadName);
  } else if (!ELEM_PROTO && typeof dlAnchor.setAttribute === 'function') {
    dlAnchor.setAttribute('href', safeHref);
    dlAnchor.setAttribute('download', downloadName);
  } else {
    return;
  }
  if (trustedDownloadAnchors && CALL_WEAKSET_ADD) {
    try { CALL_WEAKSET_ADD(trustedDownloadAnchors, dlAnchor); } catch {}
  }
  authorizedStandaloneNavHref = safeHref;
  try {
    if (CALL_HTMLELEM_CLICK) CALL_HTMLELEM_CLICK(dlAnchor);
    else if (!HTMLELEM_PROTO && typeof dlAnchor.click === 'function') dlAnchor.click();
  } finally {
    authorizedStandaloneNavHref = null;
  }
}
`;
}
