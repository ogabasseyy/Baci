const UNRECOGNIZED_HANDSET =
  /\b(?:oppo|oneplus|vivo|huawei|honor|nokia|hmd|motorola|moto|nothing(?:\s+phone)?|sony\s+xperia|asus\s+(?:zenfone|rog))\s+(?:[a-z]{1,15}[ -]+){0,2}[a-z]{0,6}[ -]*\d{1,4}[a-z]{0,3}\b/i;

export function hasUnrecognizedHandset(text: string) {
  return UNRECOGNIZED_HANDSET.test(text);
}
