const BUYING_ADVICE =
  /\b(?:red[ -]+flags?|downsides?|drawbacks?|pros and cons)\b/i;

export function isPhoneBuyingAdvice(text: string): boolean {
  return BUYING_ADVICE.test(text);
}
