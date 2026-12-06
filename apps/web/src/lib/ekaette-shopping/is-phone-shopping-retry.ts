const RETRY = /^(?:please\s+)?(?:try|check)\s+again(?:\s+please)?[.!?\s]*$/i;

export function isPhoneShoppingRetry(text: string): boolean {
  return RETRY.test(text.trim());
}
