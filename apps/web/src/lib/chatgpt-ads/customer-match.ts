import { createHash } from 'node:crypto';
import {
  type CountryCode,
  getCountries,
  parsePhoneNumberFromString,
} from 'libphonenumber-js/core';
// Pass metadata explicitly. The worker's tsx loader wraps the min entry's JSON require.
import metadata from 'libphonenumber-js/metadata.min.json';
import type { ConversionEvent } from '@/lib/analytics/ad-platform-conversion-event';

function digest(value: string) {
  return [createHash('sha256').update(value).digest('hex')];
}

const PHONE_INPUT = /^[+0-9().\s-]{8,42}$/;
const INTERNATIONAL_NUMBER = /^\+[1-9]\d{7,14}$/;

function callingNumber(value?: string, country?: CountryCode) {
  if (!value || !PHONE_INPUT.test(value)) return;
  const compact = value.replace(/[().\s-]/g, '').replace(/^00/, '+');
  if (!country && !compact.startsWith('+')) return;
  const phone = parsePhoneNumberFromString(
    compact,
    {
      defaultCountry: country,
      extract: false,
    },
    metadata
  );
  if (phone?.isPossible() && INTERNATIONAL_NUMBER.test(phone.number))
    return phone.number.slice(1);
}

function name(value?: string) {
  return value?.toLowerCase().replace(/[\s!-/:-@[-`{-~]/g, '');
}

export function chatgptCustomerMatch(
  user: ConversionEvent['user_data'],
  limited = false
) {
  if (user.measurement_consent !== true || user.analytics_consent === false)
    return {};
  const reference = user.obref ? { obref: user.obref } : {};
  if (limited) return reference;
  const code = user.country?.trim().toUpperCase() ?? '';
  const country =
    code === 'NIGERIA'
      ? 'NG'
      : getCountries(metadata).find((countryCode) => countryCode === code);
  const phone = callingNumber(user.phone, country);
  const email = user.email?.trim().toLowerCase();
  const external = user.external_id?.trim();
  const first = name(user.first_name);
  const last = name(user.last_name);
  return {
    ...reference,
    ...(email && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)
      ? { emails_sha256: digest(email) }
      : {}),
    ...(external ? { external_ids_sha256: digest(external) } : {}),
    ...(phone ? { phone_numbers_sha256: digest(phone) } : {}),
    ...(first ? { first_names_sha256: digest(first) } : {}),
    ...(last ? { last_names_sha256: digest(last) } : {}),
    ...(country ? { countries: [country] } : {}),
  };
}
