const FIRST_ORDINAL = /\b(?:first|former)\b/i;
const SECOND_ORDINAL = /\b(?:second|latter)\b/i;

export function readPhoneOrdinals(text: string) {
  const first = FIRST_ORDINAL.test(text);
  const second = SECOND_ORDINAL.test(text);
  return { first, second, index: first === second ? undefined : first ? 0 : 1 };
}
