const EXTERNAL_MEDIA = String.raw`(?:micro[ -]?sd(?:\s+cards?)?|sd\s+cards?|memory\s+cards?|external\s+(?:storage|drives?)|(?:(?:video|audio|photo)\s+)?(?:files?|recordings?))`;
const MEDIA_BEFORE_CAPACITY = new RegExp(
  String.raw`\b${EXTERNAL_MEDIA}\s*(?:(?:of\s+)?up\s+to\s+|of\s+|at\s+most\s+|[:=-]\s*)?$`,
  'i'
);
const MEDIA_AFTER_CAPACITY = new RegExp(
  String.raw`^\s*(?:of\s+|[-–]\s*)?${EXTERNAL_MEDIA}\b`,
  'i'
);

export function isExternalPhoneCapacityAt(before: string, after: string) {
  return MEDIA_BEFORE_CAPACITY.test(before) || MEDIA_AFTER_CAPACITY.test(after);
}
