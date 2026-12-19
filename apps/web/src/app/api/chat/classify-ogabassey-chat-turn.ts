import {
  analyzeFastCatalogBudget,
  numericFeature,
} from './fast-catalog-budget';
import { hasOgabasseyTransactionalIntent } from './has-ogabassey-transactional-intent';
import { readOgabasseyChatCardContext } from './read-ogabassey-chat-card-context';

const WARRANTY_POLICY = /\bwarrant(?:y|ies)\b/i;
// Older channels have no typed checkout step. Recognize a direct request
// for a contact field, never a pair of disconnected words in a reply.
const FIELD_REQUEST =
  /\b(?:provide|send|share|enter|give|tell|confirm|collect|(?:can|could|may) (?:i|we) (?:have|get)|what(?:['’]s| is| are)|who(?:['’]s| is)|(?:i|we) need)\s+(?:(?:me|us|with us)\s+)?(?:your|the)\s+/giu;
const CONTACT_VALUE =
  /^(?:(?:full|first|last|delivery|recipient|contact|billing|shipping|home)\s+){0,2}(?:name(?!\s+of\b)|surname|address|email|(?:phone|mobile)(?: number|(?=\s*(?:[.,?!:]|$)))|number|recipient|beneficiary|contact details)\b/iu;
const CONTACT_FIELD =
  /\b(?:phone number|email address|delivery address|full name|first name|last name|recipient|beneficiary)\b[^.!?\n]*\?/iu;
const LIKELY_PERSONAL =
  /\b(?:my|our)\s+(?:full\s+)?(?:name|address|email|account|password|pin|otp|(?:phone|mobile|contact)\s+number|number(?=\s*(?:is\b|[:=])))\b/i;
const LONG_NUMBER = /(?:\d[\s().+-]*){7,}/;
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

// Recognize pasted postal fields by structure, independently of language,
// merchant, or shopping intent. A price or a model number embedded in a
// sentence is not a civic number at the start of a separate address field.
export function containsPostalField(text: string): boolean {
  // A locality cannot come from a different sentence. Keep numeric
  // grouping intact so that a price suffix cannot become a house number.
  return text
    .normalize('NFKC')
    .split(/[!?]+|\.\s+/u)
    .some((sentence) =>
      postalFields(
        sentence.split(/[;:\n\r]+|(?<!\p{Nd}),|,(?!\p{Nd}{3}(?!\p{Nd}))/u)
      )
    );
}
function postalFields(fields: string[]) {
  for (let index = 0; index + 1 < fields.length; index++) {
    const line = fields[index].trim().split(/\s+/u);
    if (
      line.length < 3 ||
      line.length > 10 ||
      numericFeature(line[0], line[1]) ||
      !/^\p{Nd}{1,6}(?:[-/]\p{Nd}{1,6})?\p{L}?$/u.test(line[0])
    )
      continue;
    if (!/^\p{L}/u.test(fields[index + 1].trimStart())) continue;
    if (line.slice(1).every((word) => /^[\p{L}\p{M}.'’-]+$/u.test(word)))
      return true;
  }
  return false;
}

function isLikelyPersonal(text: string): boolean {
  if (LIKELY_PERSONAL.test(text) || containsEmail(text)) return true;
  if (!LONG_NUMBER.test(text)) return false;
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
    containsPostalField(text) ||
    containsEmail(text)
  );
}

export type OgabasseyChatTurn = {
  role: 'user' | 'assistant' | 'system';
  content: string;
  checkoutNameRequested?: true;
};

export function classifyOgabasseyChatTurn({
  role,
  content,
  checkoutNameRequested,
}: OgabasseyChatTurn) {
  if (role === 'user') {
    const commerce = hasOgabasseyTransactionalIntent(content);
    const postal = containsPostalField(content);
    const personal = postal || isLikelyPersonal(content);
    return {
      collectsContact: false,
      workflowPrompt: false,
      sensitiveContext: commerce,
      isolatesShoppingHistory: commerce || personal,
      currentCommerce: commerce || WARRANTY_POLICY.test(content),
      currentPersonal: personal,
      explicitPersonal:
        postal ||
        EXPLICIT_PHONE.test(content) ||
        EXPLICIT_PROFILE.test(content) ||
        STANDALONE_PHONE.test(content.trim()) ||
        containsEmail(content),
    };
  }
  const text = role === 'assistant' ? assistantText(content) : '';
  const commerce = hasOgabasseyTransactionalIntent(text);
  const fields = [...text.matchAll(FIELD_REQUEST)];
  const collectsContact =
    checkoutNameRequested === true ||
    fields.some((request) =>
      CONTACT_VALUE.test(text.slice(request.index + request[0].length))
    ) ||
    CONTACT_FIELD.test(text);
  const workflowPrompt =
    collectsContact || (commerce && (fields.length > 0 || text.includes('?')));
  const sensitiveContext = workflowPrompt || isSensitiveAssistantText(text);
  return {
    collectsContact,
    workflowPrompt,
    sensitiveContext,
    isolatesShoppingHistory: sensitiveContext || commerce,
    currentCommerce: false,
    currentPersonal: false,
    explicitPersonal: false,
  };
}
