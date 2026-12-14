import { catalogAlternativeSubject } from '@/app/api/chat/catalog-alternative-subject';
import { stripTerminalCatalogAlternative } from '@/app/api/chat/fast-catalog-alternative';
import { getPhoneLookupSubject } from '@/app/api/chat/get-phone-lookup-subject';
import { isPhoneOptionOnlyText } from '@/app/api/chat/is-phone-option-only-text';
import { omitPhoneOptions } from '@/app/api/chat/omit-phone-options';
import { parseRequestedPhoneOptions } from '@/app/api/chat/parse-requested-phone-options';

export function requestedPhoneOptions(clause: string, whole = false) {
  const subject =
    getPhoneLookupSubject(clause) ?? catalogAlternativeSubject(clause);
  if (!subject || (whole && /[^\s.!?;,]/u.test(clause.slice(subject.end))))
    return;
  const request = stripTerminalCatalogAlternative(subject.value);
  if (!isPhoneOptionOnlyText(omitPhoneOptions(request))) return;
  return parseRequestedPhoneOptions(request);
}
