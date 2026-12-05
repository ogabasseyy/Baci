const EXCLUSION =
  /\b(?:no|not|don['’]t|doesn['’]t|avoid(?:ing)?|exclude|except|besides)\s+(?:(?:want|need|like|take|be|have|show|me|an?|the|in|with)\s+)*$/i;

export function isPhoneOptionExcluded(prefix: string) {
  return EXCLUSION.test(prefix.slice(-80));
}
