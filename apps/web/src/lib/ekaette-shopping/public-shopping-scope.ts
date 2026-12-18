import {
  classifyOgabasseyChatTurn,
  type OgabasseyChatTurn,
} from '@/app/api/chat/classify-ogabassey-chat-turn';
import { hasCatalogProductCue } from '@/app/api/chat/fast-catalog-language';
import {
  hasUnboundAttribute,
  isPublicShoppingText,
  isUnambiguousProductText,
} from '@/app/api/chat/is-public-shopping-text';
import type { ShoppingState } from '@/schemas/ekaette-shopping-state';
import { canonicalPhoneModel } from './canonical-phone-model';
import {
  isRenderedBudgetPrompt,
  isRenderedGuidance,
} from './decision-guidance';

// Keep address and contact details on the primary path even when the
// message also contains a public product reference.
const privateContact =
  /\b(?:(?:p\W*o\W*|post(?:al)?\s*(?:office\s*)?)box|box\s*\d|pmb|mailbox|postal|avenue|ave|street|st|road|rd|lane|crescent|estate|boulevard|(?:flat|block|house)\s+\w{1,4}|apartment|compound|junction|plot|postcode|zip|reside|residence|located|(?:live|living|stay|staying|based|home|office|workplace) (?:at|in|on|by|near)|deliver\w*|ship\w*|dispatch|courier|send (?:it |this )?to|whatsapp|telegram|sms|call me|reach me|text me|dm me|mobile number|my mobile|my number|my line|starts with|ends with|digits|surname|full name|my name|house number|landmark|\d+[a-z]?\s+(?:[a-z]+\s+){0,4}(?:drive|close))\b/iu;
// Screen all shopper turns before public recovery. Product context is
// required for disclosure, never used to select an intent or an answer.
function screenNumbers(normalized: string) {
  // Check the complete number before discounting labelled capacities.
  const digits = normalized
    // Normalize monetary groups before testing phone prefixes. Leave
    // leading zero groups and every unlabelled number intact.
    .replace(/(?:₦|\bNGN)\s*[1-9]\d{0,2}(?:,\d{3}){1,2}\b/giu, (amount) =>
      amount.replaceAll(',', '')
    )
    .replace(
      /\b(?:double|triple|quadruple)\s+(?=zero|oh|one|two|three|four|five|six|seven|eight|nine|\d)/giu,
      '00 '
    )
    .replace(
      /\b(?:zero|oh|one|two|three|four|five|six|seven|eight|nine)\b/giu,
      '0'
    );
  if (
    /\b0\d|\b(?:my|our) (?:phone|mobile|line|number|contact)(?: (?:is|was|begins|ends|starts|with))*\s*\d|\b\d{1,2}(?:[\s.-]+\d{1,2})+\b/iu.test(
      digits
    )
  )
    return null;
  if (/\d(?:[\s.,?!'()₦-]*\d){8}/u.test(digits)) return null;
  // Count otherwise unlabelled fragments even when interrupted by prose.
  const fragments = digits.replace(
    /\b(?:iphone|pixel|galaxy)\s+\d{1,2}\b|(?:₦|\bNGN)\s*\d[\d,]*|\b\d+(?:\.\d+)?\s*(?:gb|tb|k|m)\b|\b\d{1,3}(?:,\d{3}){1,2}\b/giu,
    ''
  );
  if (fragments.replace(/\D/gu, '').length >= 9) return null;
  return digits;
}
function screenedShoppingInput(text: string, pendingBudget = false) {
  // Keep declarations of private attributes local regardless of the
  // service name. Product budgets are already screened as amounts below.
  const normalized = text.normalize('NFKC').replace(/\s+/gu, ' ');
  if (
    /\b(?:my|our) (?!(?:budget|priority|priorities|preference|preferences|choice|limit|(?:current |old |new )?(?:phone|device|laptop|tablet)) (?:is|are|was)\b)(?:[\p{L}\p{N}-]+ ){1,4}(?:is|are|was|number)\b/iu.test(
      normalized
    ) ||
    /\b(?:seed|recovery|mnemonic|backup)\s+(?:phrase|words?|keys?|codes?)\b/iu.test(
      normalized
    ) ||
    /[\p{L}\p{N}]\.[\p{L}]|\p{L}\.\p{N}/u.test(normalized) ||
    /\b(?:(?<!iphone )x|(?:i am|i['’]m|find me|reach me)(?: [\p{L}\p{N}_-]+){0,3} (?:on|via|at|through)|on [\p{L}\p{N}]+ (?:as|under)|fb|tiktok|threads|reddit|bluesky|mastodon|wechat|tg|(?:me|us)(?: [\p{L}-]+){0,2} (?:on|at|via|through|using)|on zoom|via zoom|invite\w*|join|add|chat|meet\w*|zoom id|channel|direct|username|dm|pm|insta|message|reach|email|follow|contact|subscribe|ping|call|ring|connect|write|text|whatsapp|snap|tweet|username|social|tag|access|send|cash|money to|funds?|payouts?|receipts?|payee|beneficiary|venmo|paypal|visa|amex|mastercard|verve|expir\w*|ending|valid (?:thru|through)|mfa|2fa|mail|dot|cvc|cvv|cid|security code|id|identifier|ig|socials?|login|secret|pin|otp|password|passcode|contact)\b/iu.test(
      normalized
    ) ||
    /\b(?!ngn\d{5,8}\b)[a-z]{3,}\d{3,}\b/iu.test(normalized)
  )
    return false;
  // Do not project compound identifiers or labelled contact fragments.
  if (
    /\b(?:my|our)\s+\S+(?:\s+\S+){0,2}\s+[-=]|\b(?!brand-new\b|open-box\b|second-hand\b|low-light\b|long-lasting\b|high-end\b|mid-range\b|water-resistant\b|pre-owned\b|dual-sim\b|all-day\b|value-for-money\b)[\p{L}]+-[\p{L}]+\b|\b(?:github|viber|slack|teams|discord|signal|mastodon|telegram)\b/iu.test(
      normalized
    )
  )
    return false;
  const scope = classifyOgabasseyChatTurn({ role: 'user', content: text });
  if (
    /\b\d{2}[-.]\d{2,4}\b/u.test(normalized) ||
    /\b(?:(?:ow(?:e|ing)\w*|debts?|dues?|arrears|outstanding|settle\w*|wired|wiring|debit|credit|transfer|deposit|refund|withdraw|deduct|revers|transaction|paym|instalment|installment|repaid|repay|settle|remit|reimburse|purchased|borrow|resend|dispatch|dispute)\w*|charged|sent|paid|pay|bought|billed|financed|receipt|invoice|declined|pending)\b/iu.test(
      normalized
    ) ||
    /\b(?:drop\s*(?:it\s*)?off|pick\s*(?:it\s*)?up|destination|residential|residing|resides?|location|postcode|postal|near|opposite|beside|behind|along|landmark|bring (?:it )?to|(?:to|at|from|in) (?:no\.? )?\d{1,4}[a-z]? [a-z]+\b|\d+[a-z]? (?:[a-z]+ ){1,4}(?:way|park|place|square|plaza|highway|court|gardens|terrace|layout|extension))\b/iu.test(
      normalized
    ) ||
    privateContact.test(normalized) ||
    scope.currentCommerce ||
    scope.currentPersonal ||
    scope.isolatesShoppingHistory
  )
    return false;
  if (
    /\b(?:hundred|thousand|million|billion)\b/iu.test(
      normalized.replace(/\b\d+(?:\.\d+)?\s+(?:thousand|million)\b/giu, '')
    )
  )
    return false;
  const digits = screenNumbers(normalized);
  if (!digits) return false;
  // Only disclose monetary values with budget context or as a direct
  // answer. An unexplained amount could describe a private transaction.
  const monetary =
    /(?:(?:₦|\bNGN)\s*\d+(?:,\d{3})*(?:\.\d{1,2})?[km]?|\b(?:\d{1,3}(?:,\d{3}){1,2}|\d{1,6}(?:\.\d{1,2})?(?:[km]|\s+(?:thousand|million)(?: naira)?|\s+(?:naira|ngn))))\b/giu;
  for (const match of digits.matchAll(monetary)) {
    const prefix = digits.slice(0, match.index).trim();
    const suffix = digits.slice(match.index + match[0].length).trim();
    if (!prefix && /^[.!?]*$/u.test(suffix)) return pendingBudget;
    if (
      !/\b(?:under|below|within|up to|less than|at most|max|maximum|limit|budget|spend|afford)(?: (?:is|of|about|around))?\s*[:=]?$/iu.test(
        prefix
      ) &&
      !/^budget\b/iu.test(suffix)
    )
      return false;
  }
  const visible = digits.replace(
    /(?:(?:₦|\bNGN)\s*\d{5,8}|(?:₦|\bNGN\s*)?\b(?:\d{1,3}(?:,\d{3}){1,2}|\d{1,6}(?:\.\d{1,2})?(?:[km]|\s+(?:thousand|million)(?: naira)?|\s+(?:naira|ngn))))\b/giu,
    ' budget '
  );
  const identifiers = visible.replace(
    /\b(?:16|32|64|128|256|512|1024)\s*gb\b|\b[1248]\s*tb\b/giu,
    ' capacity '
  );
  if (/\d(?:[\s.,?!'()-]*\d){4}/u.test(identifiers)) return false;
  // Refuse financial/account data and opaque numeric identifiers even
  // alongside public products. Never interpret them as purchase preferences.
  if (
    /\b(?:user\s*(?:name|id)|(?:my|our|social|user|via|using|the) (?:[\p{L}\p{N}-]+ ){0,4}(?:handle|alias|screen name|nickname|number|line|location|residence|contact|details)|(?<!will )(?<!can )(?<!could )(?<!would )(?<!should )(?<!to )handle|alias|profile|social media|(?:ring|message|find|follow|ping|add|chat|connect|write|dm|reach|call|meet|locate) (?:with |to )?(?:me|us)|instagram|facebook|twitter|tiktok|snapchat|linkedin|wechat|signal|discord|messenger|skype|facetime|gmail|hotmail|yahoo|outlook|icloud|e-mail|mailbox|mailing)\b/iu.test(
      visible
    ) ||
    /\b(?:auth\w*|login|log in|sign in|pass\w*|verif\w*|codes?|tokens?|references?|refs?|balances?|statements?|credentials?|recover\w*|logins?|keys?|security|secrets?|pins?|passwords?|passcodes?|backup codes?|otps?|private|confidential|check\s*out|cart|basket|voucher\w*|coupon\w*|promo\w*|discount\w*|redeem\w*|accounts?|wallet|bank\w*|cards?|bnpl|loans?|password|pin|otp|bvn|nin|address|email|contact|recipient|delivery|orders?|invoice|tracking|refund|checkout|cvv|phone number)\b/iu.test(
      visible
    )
  )
    return false;
  return isUnambiguousProductText(visible);
}
export function safeShoppingConversation(
  messages: readonly OgabasseyChatTurn[],
  prior?: ShoppingState,
  local = false
) {
  const users = messages.filter((t) => t.role === 'user');
  if (
    !users.length ||
    hasUnboundAttribute(
      messages
        .map((turn, i) => {
          if (turn.role !== 'user') return '';
          const prompt = messages[i - 1];
          // A validated numeric answer is bound to its own prompt.
          if (
            prompt?.role === 'assistant' &&
            isRenderedBudgetPrompt(prompt.content) &&
            /^\d{5,8}$/u.test(turn.content.trim())
          )
            return '';
          return turn.content;
        })
        .join('\n')
    )
  )
    return false;
  if (
    users.length > 1 &&
    !screenNumbers(
      users
        .map((t) => t.content)
        .join(' ')
        .normalize('NFKC')
    )
  )
    return false;
  for (const [index, turn] of messages.entries()) {
    if (turn.role !== 'user') continue;
    const before = messages[index - 1];
    const answering = turn === users.at(-1);
    const budgetContext = answering
      ? prior?.coaching?.missingDecisionInput === 'budget'
      : true; // The original rendered prompt, never today's ceiling, binds history.
    const pending =
      budgetContext &&
      (!before
        ? answering && messages.length === 1
        : before.role === 'assistant' &&
          isRenderedBudgetPrompt(before.content));
    const text = turn.content.trim();
    if (
      !screenedShoppingInput(
        local && pending && /^[1-9]\d{4,7}$/u.test(text) ? `₦${text}` : text,
        pending
      )
    )
      return false;
  }
  // An unrecognized assistant message cannot solicit a coaching
  // field. Screen both sides with the same policy, including imperatives.
  for (const turn of messages) {
    if (turn.role !== 'assistant' || isRenderedGuidance(turn.content)) continue;
    if (
      turn.checkoutNameRequested ||
      turn.content.includes('?') ||
      !screenedShoppingInput(turn.content)
    )
      return false;
  }
  const origin = messages.findLast((t) => t.role === 'assistant');
  if (
    prior?.coaching?.missingDecisionInput &&
    origin &&
    !isRenderedGuidance(origin.content) &&
    !hasCatalogProductCue(users.at(-1)?.content ?? '')
  )
    return false;
  return true;
}
export function safeShoppingState(prior?: ShoppingState) {
  const capacity = (n: number) =>
    [16, 32, 64, 128, 256, 512, 1024, 2048, 4096, 8192, 16384].includes(n);
  if (
    prior?.coaching?.requirements?.storage?.some((n) => !capacity(n)) ||
    prior?.targets.some((t) => t.storage.some((n) => !capacity(n))) ||
    (prior?.suggestion && !capacity(prior.suggestion.gb))
  )
    return false;
  if (
    prior?.targets.some(
      (t) =>
        !canonicalPhoneModel(t.model) ||
        t.colors.some((f) => !isPublicShoppingText(f))
    )
  )
    return false;
  if (
    prior?.coaching?.requirements?.colors?.some((f) => !isPublicShoppingText(f))
  )
    return false;
  if (prior?.displayed?.some((t) => t && !canonicalPhoneModel(t.model)))
    return false;
  return true;
}
export function publicShoppingScope(
  messages: readonly OgabasseyChatTurn[],
  prior?: ShoppingState
) {
  if (!safeShoppingState(prior) || !safeShoppingConversation(messages, prior))
    return false;
  const users = messages.filter((t) => t.role === 'user');
  return (
    !!prior?.coaching?.missingDecisionInput ||
    !!prior?.targets.length ||
    !!prior?.displayed?.length ||
    users.some((t) => hasCatalogProductCue(t.content))
  );
}
