export function buildSsrMarkupSanitizerSnippet(): string {
  return `
const BLOCKED_CONTAINER_TAGS = new SAFE_SET_CTOR(['script', 'iframe', 'object']);
const BLOCKED_VOID_TAGS = new SAFE_SET_CTOR(['meta', 'base', 'embed']);

function isHtmlTagDelimiter(ch) {
  return ch === -1 || ch === 62 || ch === 47 || ch === 32 || ch === 9 || ch === 10 || ch === 12 || ch === 13;
}

function findHtmlTagEnd(s, startIdx, len) {
  let quote = 0;
  for (let i = startIdx; i < len; i++) {
    const ch = SAFE_STR_CHAR_CODE(s, i);
    if (quote !== 0) {
      if (ch === quote) quote = 0;
    } else if (ch === 34 || ch === 39) {
      quote = ch;
    } else if (ch === 62) {
      return i;
    }
  }
  return -1;
}

function findHtmlCommentEnd(s, commentStart, len) {
  if (commentStart + 4 < len && SAFE_STR_CHAR_CODE(s, commentStart + 4) === 62) {
    return commentStart + 5;
  }
  if (
    commentStart + 5 < len &&
    SAFE_STR_CHAR_CODE(s, commentStart + 4) === 45 &&
    SAFE_STR_CHAR_CODE(s, commentStart + 5) === 62
  ) {
    return commentStart + 6;
  }
  let pos = commentStart + 4;
  while (pos < len) {
    const dash = SAFE_STR_INDEX_OF(s, '--', pos);
    if (dash === -1) return len;
    if (dash + 2 < len && SAFE_STR_CHAR_CODE(s, dash + 2) === 62) {
      return dash + 3;
    }
    if (
      dash + 3 < len &&
      SAFE_STR_CHAR_CODE(s, dash + 2) === 33 &&
      SAFE_STR_CHAR_CODE(s, dash + 3) === 62
    ) {
      return dash + 4;
    }
    pos = dash + 1;
  }
  return len;
}

function findMatchingBlockedEndTag(s, startPos, len, lowerTag) {
  const tLen = lowerTag.length;
  let searchPos = startPos;
  while (searchPos < len) {
    const closeIdx = SAFE_STR_INDEX_OF(s, '</', searchPos);
    if (closeIdx === -1) return len;
    const namePos = closeIdx + 2;
    if (namePos + tLen > len) return len;
    let matched = true;
    for (let j = 0; j < tLen; j++) {
      const ch = SAFE_STR_CHAR_CODE(s, namePos + j);
      const lowerCh = ch >= 65 && ch <= 90 ? ch + 32 : ch;
      if (lowerCh !== SAFE_STR_CHAR_CODE(lowerTag, j)) {
        matched = false;
        break;
      }
    }
    const afterPos = namePos + tLen;
    const afterCh = afterPos < len ? SAFE_STR_CHAR_CODE(s, afterPos) : -1;
    if (matched && isHtmlTagDelimiter(afterCh)) {
      const endGt = SAFE_STR_INDEX_OF(s, '>', afterPos);
      return endGt === -1 ? len : endGt + 1;
    }
    searchPos = closeIdx + 2;
  }
  return len;
}

function neutralizeExecutableSsrMarkup(rawHtml) {
  const s = SAFE_STRING(rawHtml);
  const len = s.length;
  if (SAFE_STR_INDEX_OF(s, '<') === -1) return s;
  let out = '';
  let cursor = 0;
  while (cursor < len) {
    const lt = SAFE_STR_INDEX_OF(s, '<', cursor);
    if (lt === -1) {
      out += SAFE_STR_SLICE(s, cursor);
      break;
    }
    if (
      lt + 3 < len &&
      SAFE_STR_CHAR_CODE(s, lt + 1) === 33 &&
      SAFE_STR_CHAR_CODE(s, lt + 2) === 45 &&
      SAFE_STR_CHAR_CODE(s, lt + 3) === 45
    ) {
      const commentEnd = findHtmlCommentEnd(s, lt, len);
      out += SAFE_STR_SLICE(s, cursor, commentEnd);
      cursor = commentEnd;
      continue;
    }
    let p = lt + 1;
    let isClose = false;
    if (p < len && SAFE_STR_CHAR_CODE(s, p) === 47) {
      isClose = true;
      p++;
    }
    const nameStart = p;
    while (p < len) {
      const c = SAFE_STR_CHAR_CODE(s, p);
      if ((c >= 65 && c <= 90) || (c >= 97 && c <= 122) || (c >= 48 && c <= 57)) p++;
      else break;
    }
    if (p === nameStart) {
      out += SAFE_STR_SLICE(s, cursor, lt + 1);
      cursor = lt + 1;
      continue;
    }
    const nextCh = p < len ? SAFE_STR_CHAR_CODE(s, p) : -1;
    const tag = isHtmlTagDelimiter(nextCh) ? SAFE_STR_TO_LOWER(SAFE_STR_SLICE(s, nameStart, p)) : '';
    const isContainer = tag !== '' && SAFE_SET_HAS(BLOCKED_CONTAINER_TAGS, tag);
    const isVoid = tag !== '' && SAFE_SET_HAS(BLOCKED_VOID_TAGS, tag);
    if (!isContainer && !isVoid) {
      const tagEnd = findHtmlTagEnd(s, p, len);
      if (tagEnd === -1) {
        out += SAFE_STR_SLICE(s, cursor);
        break;
      }
      out += SAFE_STR_SLICE(s, cursor, tagEnd + 1);
      cursor = tagEnd + 1;
      continue;
    }
    out += SAFE_STR_SLICE(s, cursor, lt);
    const tagEnd = findHtmlTagEnd(s, p, len);
    if (tagEnd === -1) break;
    let prevNonWs = tagEnd - 1;
    while (prevNonWs >= p && SAFE_STR_CHAR_CODE(s, prevNonWs) <= 32) prevNonWs--;
    const selfClosing = !isClose && SAFE_STR_CHAR_CODE(s, prevNonWs) === 47;
    cursor = tagEnd + 1;
    if (isContainer && !isClose && !selfClosing) {
      cursor = findMatchingBlockedEndTag(s, cursor, len, tag);
    }
  }
  return out;
}
`;
}
