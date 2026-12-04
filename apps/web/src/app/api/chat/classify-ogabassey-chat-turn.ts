import { analyzeFastCatalogBudget } from './fast-catalog-budget';
import { readOgabasseyChatCardContext } from './read-ogabassey-chat-card-context';

const COMMERCE_ACTION =
  /\b(?:cart|checkout|orders?|payments?|paid|pay|transfer|bank|cancel\w*|refund\w*|returns?|exchange\w*|receipt|tracking|track|shipping|parcel|package|arriv\w*|deliver\w*|instal{1,2}ments?|add\s+(?:it|this|that|them|these|those|one))\b/i;
const WARRANTY_POLICY = /\bwarrant(?:y|ies)\b/i;
const ASSISTANT_ORDER_CONTEXT =
  /\b(?:cart|checkout|payments?|paid|pay|bank transfer|refund\w*|receipt|tracking(?:\s+number)?|parcel|delivery address|(?:your|my|existing|previous|recent|cancelled|confirmed|pending)\s+orders?|orders?\s+(?:number|reference|status|history|in your account))\b|\border\s+#\w+/i;
const PERSONAL_DETAILS =
  /\b(?:(?:your|the)\s+(?:[\p{L}-]+\s+){0,3}(?:name|phone|address|email|number|details)|recipient|beneficiary)\b/iu;
const REQUEST_WORD =
  /\b(?:provide|send|share|enter|give|tell|need|confirm|have|get|collect)\b/i;
const LIKELY_PERSONAL =
  /\b(?:my|our)\s+(?:full\s+)?(?:name|phone|address|email|number|account|password|pin|otp)\b/i;
const LONG_NUMBER = /(?:\d[\s().+-]*){7,}/;
const MARKED_NAIRA_AMOUNT = /₦\s*\d|\bngn\s*\d|\bn(?=\d)|\d\s+(?:naira|ngn)\b/i;
const EXPLICIT_PHONE =
  /\b(?:my|our)\s+(?:phone|mobile|number)(?:\s+number)?\s*(?:is|:|=)\s*\+?\d(?:[\s().+-]*\d){6,14}\b/i;
const ASSISTANT_PHONE_DECLARATION =
  /\b(?:your|the)\s+(?:contact\s+)?(?:phone|mobile)(?:\s+number)?\s*(?:is|:|=)\s*\+?\d(?:[\s().+-]*\d){6,14}\b/i;
const EXPLICIT_PROFILE =
  /\b(?:my|our)\s+(?:full\s+)?(?:name|email|address)\s*(?:is|:|=)\s*\S+/i;
const STANDALONE_PHONE = /^\+?(?:\d[\s().+-]*){10,15}$/;

function containsEmail(text: string): boolean {
  for (
    let index = text.indexOf('@');
    index !== -1;
    index = text.indexOf('@', index + 1)
  ) {
    const before = text[index - 1];
    const after = text[index + 1];
    if (before && after && !/[\s@]/.test(before) && !/[\s@]/.test(after))
      return true;
  }
  return false;
}

function isLikelyPersonal(text: string): boolean {
  if (LIKELY_PERSONAL.test(text) || containsEmail(text)) return true;
  if (!LONG_NUMBER.test(text)) return false;
  if (!MARKED_NAIRA_AMOUNT.test(text)) return true;
  const budget = analyzeFastCatalogBudget(text, 'NGN');
  return !budget.price || budget.invalid || LONG_NUMBER.test(budget.searchText);
}

function assistantText(content: string): string {
  return readOgabasseyChatCardContext(content)?.text ?? content;
}

function isSensitiveAssistantText(text: string): boolean {
  return (
    EXPLICIT_PHONE.test(text) ||
    ASSISTANT_PHONE_DECLARATION.test(text) ||
    STANDALONE_PHONE.test(text.trim()) ||
    EXPLICIT_PROFILE.test(text) ||
    containsEmail(text) ||
    (PERSONAL_DETAILS.test(text) &&
      (REQUEST_WORD.test(text) || text.includes('?'))) ||
    (COMMERCE_ACTION.test(text) && text.includes('?'))
  );
}

export type OgabasseyChatTurn = {
  role: 'user' | 'assistant' | 'system';
  content: string;
};

export function classifyOgabasseyChatTurn({
  role,
  content,
}: OgabasseyChatTurn) {
  if (role === 'user') {
    const commerce = COMMERCE_ACTION.test(content);
    const personal = isLikelyPersonal(content);
    return {
      sensitiveContext: commerce,
      isolatesShoppingHistory: commerce || personal,
      currentCommerce: commerce || WARRANTY_POLICY.test(content),
      currentPersonal: personal,
      explicitPersonal:
        EXPLICIT_PHONE.test(content) ||
        EXPLICIT_PROFILE.test(content) ||
        STANDALONE_PHONE.test(content.trim()) ||
        containsEmail(content),
    };
  }
  const text = role === 'assistant' ? assistantText(content) : '';
  const sensitiveContext = isSensitiveAssistantText(text);
  return {
    sensitiveContext,
    isolatesShoppingHistory:
      sensitiveContext || ASSISTANT_ORDER_CONTEXT.test(text),
    currentCommerce: false,
    currentPersonal: false,
    explicitPersonal: false,
  };
}
