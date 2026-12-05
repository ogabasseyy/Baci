import { parsePhoneOptions } from './ogabassey-phone-options';

export function parseRequestedPhoneOptions(text: string) {
  return parsePhoneOptions(text, true);
}
