export function buildRuntimeSubframeInsertionGuardSnippet(): string {
  return `
const SUBFRAME_SELECTOR = 'iframe,frame,fencedframe,portal,object,embed';
const GET_NODE_TYPE_SG = bindNativeGetter(NODE_PROTO, 'nodeType');
const CALL_ELEM_QSEL_SG = bindNativeMethod(ELEM_PROTO, 'querySelector');
const DOC_FRAG_PROTO_SG = typeof DocumentFragment === 'function' ? DocumentFragment.prototype : null;
const CALL_FRAG_QSEL_SG = bindNativeMethod(DOC_FRAG_PROTO_SG, 'querySelector');
const SHADOW_PROTO_SG = typeof ShadowRoot === 'function' ? ShadowRoot.prototype : null;
const CHAR_DATA_PROTO_SG = typeof CharacterData === 'function' ? CharacterData.prototype : null;
const DOC_TYPE_PROTO_SG = typeof DocumentType === 'function' ? DocumentType.prototype : null;
const TEMPLATE_PROTO_SG = typeof HTMLTemplateElement === 'function' ? HTMLTemplateElement.prototype : null;
const DOM_PARSER_PROTO_SG = typeof DOMParser === 'function' ? DOMParser.prototype : null;

function isForbiddenSubframeTagName(rawTag) {
  if (typeof rawTag !== 'string' || rawTag.length === 0) return false;
  const local = rawTag.includes(':') ? rawTag.split(':').pop() || rawTag : rawTag;
  return NATIVE_RE_TEST_ST(FORBIDDEN_SUBFRAME_TAG_RE, NATIVE_STR_TRIM(local));
}

function assertNoSubframeInNode(node) {
  if (!node || typeof node !== 'object') return;
  const rawTag =
    readTrustedProp(GET_ELEM_TAG_NAME, ELEM_PROTO, node, 'tagName') ??
    (!ELEM_PROTO && typeof node.tagName === 'string' ? node.tagName : '');
  if (isForbiddenSubframeTagName(rawTag)) {
    rejectBlockedNetworkApi('Subframe element <' + rawTag + '>');
  }
  if (CALL_ELEM_QSEL_SG) {
    let hasElemSubframe = false;
    try { hasElemSubframe = CALL_ELEM_QSEL_SG(node, SUBFRAME_SELECTOR) !== null; } catch {}
    if (hasElemSubframe) rejectBlockedNetworkApi('Subframe descendant element');
  }
  if (CALL_FRAG_QSEL_SG) {
    let hasFragSubframe = false;
    try { hasFragSubframe = CALL_FRAG_QSEL_SG(node, SUBFRAME_SELECTOR) !== null; } catch {}
    if (hasFragSubframe) rejectBlockedNetworkApi('Subframe fragment element');
  }
  const nodeType = readTrustedProp(GET_NODE_TYPE_SG, NODE_PROTO, node, 'nodeType');
  if (!CALL_ELEM_QSEL_SG && !CALL_FRAG_QSEL_SG && (nodeType === undefined || nodeType === 1 || nodeType === 11)) {
    const kids = Array.isArray(node.childNodes) ? node.childNodes : Array.isArray(node.children) ? node.children : null;
    if (kids) {
      for (let i = 0; i < kids.length; i++) assertNoSubframeInNode(kids[i]);
    }
  }
}

function wrapSingleNodeInsert(proto, methodName) {
  if (!proto || !(methodName in proto)) return;
  const orig = bindNativeMethod(proto, methodName);
  if (!orig) return;
  defineLockedValue(proto, methodName, function guardedSingleInsert(first, second) {
    assertNoSubframeInNode(first);
    return arguments.length >= 2 ? orig(this, first, second) : orig(this, first);
  });
}

function wrapVariadicNodeInsert(proto, methodName) {
  if (!proto || !(methodName in proto)) return;
  const orig = proto[methodName];
  if (typeof orig !== 'function') return;
  const applyOrig = Function.prototype.apply.bind(orig);
  defineLockedValue(proto, methodName, function guardedVariadicInsert() {
    for (let i = 0; i < arguments.length; i++) assertNoSubframeInNode(arguments[i]);
    return applyOrig(this, arguments);
  });
}

function installSubframeInsertionGuard() {
  if (NODE_PROTO) {
    wrapSingleNodeInsert(NODE_PROTO, 'appendChild');
    wrapSingleNodeInsert(NODE_PROTO, 'insertBefore');
    wrapSingleNodeInsert(NODE_PROTO, 'replaceChild');
  }
  for (const p of [ELEM_PROTO, DOC_PROTO, DOC_FRAG_PROTO_SG, SHADOW_PROTO_SG]) {
    wrapVariadicNodeInsert(p, 'append');
    wrapVariadicNodeInsert(p, 'prepend');
    wrapVariadicNodeInsert(p, 'replaceChildren');
  }
  for (const p of [ELEM_PROTO, CHAR_DATA_PROTO_SG, DOC_TYPE_PROTO_SG]) {
    wrapVariadicNodeInsert(p, 'before');
    wrapVariadicNodeInsert(p, 'after');
    wrapVariadicNodeInsert(p, 'replaceWith');
  }
  const rangeProto = typeof Range === 'function' ? Range.prototype : null;
  wrapSingleNodeInsert(rangeProto, 'insertNode');
  wrapSingleNodeInsert(rangeProto, 'surroundContents');
  if (DOC_PROTO) {
    wrapSingleNodeInsert(DOC_PROTO, 'importNode');
    wrapSingleNodeInsert(DOC_PROTO, 'adoptNode');
  }
  if (DOM_PARSER_PROTO_SG && 'parseFromString' in DOM_PARSER_PROTO_SG) {
    const origParse = bindNativeMethod(DOM_PARSER_PROTO_SG, 'parseFromString');
    if (origParse) {
      defineLockedValue(DOM_PARSER_PROTO_SG, 'parseFromString', function guardedParseFromString(str, type) {
        const markup = \`\${str}\`;
        if (NATIVE_RE_TEST_ST(FORBIDDEN_SUBFRAME_HTML_RE, markup)) {
          rejectBlockedNetworkApi('DOMParser subframe markup');
        }
        const doc = origParse(this, markup, type);
        if (doc && typeof doc === 'object') assertNoSubframeInNode(doc.documentElement || doc);
        return doc;
      });
    }
  }
  if (TEMPLATE_PROTO_SG) {
    wrapHtmlSinkSetter(TEMPLATE_PROTO_SG, 'innerHTML');
    const contentDesc = NATIVE_OBJ_GET_OWN_DESC(TEMPLATE_PROTO_SG, 'content');
    if (contentDesc && contentDesc.configurable && typeof contentDesc.get === 'function') {
      const getContent = NATIVE_FN_CALL.bind(contentDesc.get);
      defineLockedGetter(TEMPLATE_PROTO_SG, 'content', function guardedTemplateContent() {
        const frag = getContent(this);
        assertNoSubframeInNode(frag);
        return frag;
      });
    }
  }
}
`;
}
