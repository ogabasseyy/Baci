import { matchOgabasseyPhoneModels } from './match-ogabassey-phone-models';

const BATTERY_HEALTH = /\bbattery[ -]+health\b/i;
const SELECTION = /\b(?:with|want|need|must have|require)\s+[^.!?;]{0,30}$/i;
const THRESHOLD_AFTER =
  /^\s+(?:of\s+|(?:at least|above|over|under|below|minimum)\s+)?\d{1,3}\s*(?:%|percent\b)/i;
const THRESHOLD_BEFORE = /\b\d{1,3}\s*(?:%|percent)\s*$/i;
const SHOPPING_CUE =
  /\b(?:show|find|carry|buy|sell|want|need|require|looking for|do you have)\b/i;
const MANDATORY_SELECTION =
  /(?:^|[.!?;]\s*)(?:and\s+)?(?:(?:i|we|it|they|both|(?:this|that|the) (?:one|phone)|(?:the )?(?:first|second|former|latter)(?: (?:one|phone|model|option))?)\s+(?:must|(?:has|have|needs?) to)|must\s+(?:have|be))\s+[^.!?;]{0,30}$/i;
const ATTRIBUTE_SUBJECT =
  /(?:^|[.!?;,:]\s*)(?:and\s+)?(?:(?:the|its|their)\s+)?$/i;
const MANDATORY_VALUE = /^\s+(?:must|(?:has|needs)\s+to)\s+(?:be|stay)\b/i;

export function readBatteryHealthIntent(text: string) {
  const mention = BATTERY_HEALTH.exec(text);
  if (!mention) return undefined;
  const prefix = text.slice(0, mention.index);
  const before = prefix.slice(-55);
  const after = text.slice(mention.index + mention[0].length);
  const threshold =
    THRESHOLD_BEFORE.test(before) || THRESHOLD_AFTER.test(after);
  const [model] = matchOgabasseyPhoneModels(prefix);
  const namedSelection =
    model &&
    /^\s*(?:(?:a|an|the|apple)\s+)*$/i.test(prefix.slice(0, model.start));
  const selection = SELECTION.test(before);
  return MANDATORY_SELECTION.test(prefix.trimStart()) ||
    (MANDATORY_VALUE.test(after) &&
      ATTRIBUTE_SUBJECT.test(prefix.trimStart())) ||
    (SHOPPING_CUE.test(before) && (selection || threshold)) ||
    (namedSelection && selection && threshold)
    ? 'requirement'
    : 'question';
}
