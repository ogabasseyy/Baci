const SHOPPING_REQUEST =
  /\b(?:show|sell|buy|carry|stock|price|cost|available|availability|cheaper|looking\s+for|i\s+(?:need|want)|how\s+much|do\s+you\s+have)\b/i;

export function requestsPhoneListingFacts(text: string): boolean {
  return SHOPPING_REQUEST.test(text);
}
