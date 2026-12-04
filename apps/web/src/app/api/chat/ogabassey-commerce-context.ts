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
const INDEPENDENT_TOPIC =
  /^(?:(?:(?:please|can\s+you|could\s+you|would\s+you)\s+)?tell\s+me\s+(?:a|another)\s+(?:joke|story|riddle|fun\s+fact)|(?:what\s+is|what['’]s)\s+(?:artificial\s+intelligence|machine\s+learning|ai)|what\s+can\s+i\s+do\s+to\s+relax|(?:what\s+is|what['’]s)\s+(?:the\s+)?weather(?:\s+in\s+(?:lagos|abuja|nigeria))?)[\s.!?]*$/i;
const LIKELY_PERSONAL =
  /\b(?:my|our)\s+(?:full\s+)?(?:name|phone|address|email|number|account|password|pin|otp)\b/i;
const LONG_NUMBER = /(?:\d[\s().+-]*){7,}/;
const MARKED_NAIRA_AMOUNT = /₦\s*\d|\bngn\s*\d|\bn(?=\d)|\d\s+naira\b/i;
const EXPLICIT_PHONE =
  /\b(?:my|our)\s+(?:phone|mobile|number)(?:\s+number)?\s*(?:is|:|=)\s*\+?\d(?:[\s().+-]*\d){6,14}\b/i;
const ASSISTANT_PHONE_DECLARATION =
  /\b(?:your|the)\s+(?:contact\s+)?(?:phone|mobile)(?:\s+number)?\s*(?:is|:|=)\s*\+?\d(?:[\s().+-]*\d){6,14}\b/i;
const EXPLICIT_PROFILE =
  /\b(?:my|our)\s+(?:full\s+)?(?:name|email|address)\s*(?:is|:|=)\s*\S+/i;
const STANDALONE_PHONE = /^\+?(?:\d[\s().+-]*){10,15}$/;
const COURTESY =
  /^(?:hi|hello|hey|thanks|thank\s+you|how\s+are\s+you)[\s.!?]*$/i;
const AFFIRMATIVE = /^(?:yes(?:\s+please)?|yeah|yep|sure|okay|ok)[\s.!?]*$/i;
const ANOTHER_JOKE =
  /(?:^|[.!?]\s+)(?:would\s+you\s+like|do\s+you\s+want)\s+another\s+joke[\s.!?]*$/i;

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

export function isIndependentTopic(text: string): boolean {
  return INDEPENDENT_TOPIC.test(text.trim());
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

function isSensitiveContext(message: {
  role: 'user' | 'assistant' | 'system';
  content: string;
}): boolean {
  if (message.role === 'user') return COMMERCE_ACTION.test(message.content);
  if (message.role === 'system') return false;
  return isSensitiveAssistantText(assistantText(message.content));
}

function isolatesShoppingHistory(message: {
  role: 'user' | 'assistant' | 'system';
  content: string;
}): boolean {
  if (message.role === 'user')
    return (
      COMMERCE_ACTION.test(message.content) || isLikelyPersonal(message.content)
    );
  if (message.role === 'system') return false;
  const text = assistantText(message.content);
  return ASSISTANT_ORDER_CONTEXT.test(text) || isSensitiveAssistantText(text);
}

export function getOgabasseyShoppingHistory(
  messages: Array<{ role: 'user' | 'assistant' | 'system'; content: string }>
) {
  const conversation = messages.filter((message) => message.role !== 'system');
  const boundary = conversation
    .slice(0, -1)
    .findLastIndex(isolatesShoppingHistory);
  return conversation.slice(boundary + 1);
}

export function resolveOgabasseyCommerceContext(
  messages: Array<{ role: 'user' | 'assistant' | 'system'; content: string }>
): {
  guarded: boolean;
  isolateHistory: boolean;
  needsClarification: boolean;
  promptOverride: string | null;
  explicitPersonal: boolean;
} {
  const conversation = messages.filter((message) => message.role !== 'system');
  const last = conversation.at(-1);
  const prior = conversation.slice(0, -1);
  const isolateHistory = prior.some(isolatesShoppingHistory);
  const lastRisk = prior.findLastIndex(isSensitiveContext);
  const lastTopic = prior.findLastIndex(
    (message) => message.role === 'user' && isIndependentTopic(message.content)
  );
  const previous = prior.at(-1);
  const topic = prior[lastTopic];
  const continueJoke =
    isolateHistory &&
    last?.role === 'user' &&
    AFFIRMATIVE.test(last.content.trim()) &&
    previous?.role === 'assistant' &&
    ANOTHER_JOKE.test(previous.content.trim()) &&
    lastTopic > lastRisk &&
    topic?.role === 'user' &&
    /\b(?:a|another)\s+joke\b/i.test(topic.content);
  const currentCommerce =
    last?.role === 'user' &&
    (COMMERCE_ACTION.test(last.content) || WARRANTY_POLICY.test(last.content));
  const currentPersonal =
    last?.role === 'user' && isLikelyPersonal(last.content);
  const explicitPersonal = Boolean(
    last?.role === 'user' &&
      (EXPLICIT_PHONE.test(last.content) ||
        EXPLICIT_PROFILE.test(last.content) ||
        STANDALONE_PHONE.test(last.content.trim()) ||
        containsEmail(last.content))
  );
  const independent =
    last?.role === 'user' &&
    (isIndependentTopic(last.content) || COURTESY.test(last.content.trim()));
  const guarded = Boolean(
    currentCommerce ||
      currentPersonal ||
      ((lastRisk >= 0 || isolateHistory) && !independent && !continueJoke)
  );
  return {
    guarded,
    isolateHistory,
    needsClarification: guarded && !currentCommerce,
    promptOverride: continueJoke ? 'Tell me another joke.' : null,
    explicitPersonal,
  };
}
