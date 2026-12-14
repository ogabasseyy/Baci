const ALTERNATIVE_SUBJECT = /^\s*(?:how|what)\s+about\s+([a-z0-9][^.!?]*)/i;

export function catalogAlternativeSubject(text: string) {
  const match = ALTERNATIVE_SUBJECT.exec(text);
  return match ? { value: match[1], end: match[0].length } : undefined;
}
