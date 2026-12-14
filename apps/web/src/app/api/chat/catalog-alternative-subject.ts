const ALTERNATIVE_SUBJECT = /^\s*(?:how|what)\s+about\s+([a-z0-9][^.!?]*)/i;

export function catalogAlternativeSubject(text: string) {
  return ALTERNATIVE_SUBJECT.exec(text)?.[1];
}
