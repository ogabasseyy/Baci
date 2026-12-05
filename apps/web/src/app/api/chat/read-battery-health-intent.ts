const BATTERY_HEALTH = /\bbattery[ -]+health\b/i;
const SELECTION = /\b(?:with|want|need|must have|require)\s+[^.!?;]{0,30}$/i;
const THRESHOLD_AFTER =
  /^\s+(?:of\s+|(?:at least|above|over|under|below|minimum)\s+)?\d{1,3}\s*(?:%|percent\b)/i;
const THRESHOLD_BEFORE = /\b\d{1,3}\s*(?:%|percent)\s*$/i;
const SHOPPING_CUE =
  /\b(?:show|find|carry|buy|sell|want|need|require|looking for|do you have)\b/i;

export function readBatteryHealthIntent(text: string) {
  const mention = BATTERY_HEALTH.exec(text);
  if (!mention) return undefined;
  const before = text.slice(Math.max(0, mention.index - 55), mention.index);
  const after = text.slice(mention.index + mention[0].length);
  const threshold =
    THRESHOLD_BEFORE.test(before) || THRESHOLD_AFTER.test(after);
  return SHOPPING_CUE.test(before) && (SELECTION.test(before) || threshold)
    ? 'requirement'
    : 'question';
}
