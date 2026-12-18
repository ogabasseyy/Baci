import type { DataExposurePolicy } from '@baci/shared/contracts';

const MAX_TRAVERSAL_DEPTH = 8;

const SENSITIVE_KEY_SUBSTRINGS: readonly string[] = [
  'mail',
  'phone',
  'mobile',
  'msisdn',
  'whatsapp',
  'addr',
  'street',
  'customername',
  'recipientname',
  'buyername',
  'contactname',
  'givenname',
  'familyname',
  'legalname',
  'displayname',
  'holdername',
  'fullname',
  'firstname',
  'lastname',
  'middlename',
  'nickname',
  'surname',
  'username',
  'bankaccount',
  'accountnumber',
  'acct',
  'cardnumber',
  'creditcard',
  'iban',
  'routingnumber',
  'passport',
  'birth',
  'nationalid',
  'governmentid',
  'driverslicense',
  'driverlicense',
  'taxid',
  'taxidentification',
  'ipaddress',
  'secret',
  'apikey',
  'password',
  'token',
];

const SAFE_NON_PERSON_NAME_KEYS = new Set([
  'productname',
  'businessname',
  'storename',
  'merchantname',
  'brandname',
  'categoryname',
  'branchname',
  'itemname',
  'planname',
  'filename',
  'hostname',
  'domainname',
  'eventname',
  'capabilityname',
  'toolname',
  'bankname',
]);

const SENSITIVE_TOKEN_KEYS = new Set([
  'tel',
  'cell',
  'fax',
  'handle',
  'nin',
  'bvn',
  'ssn',
  'dob',
]);

const PERSON_CONTEXT_KEY_SUBSTRINGS: readonly string[] = [
  'customer',
  'buyer',
  'recipient',
  'contact',
  'person',
  'profile',
  'shipping',
  'billing',
  'delivery',
  'destination',
  'payer',
  'payee',
];

/** Non-PII operational metadata keys that contain a person/shipping prefix (e.g. shippingStatus). */
const SAFE_OPERATIONAL_KEYS = new Set([
  'shippingstatus',
  'shippingprovider',
  'shippingmethod',
  'shippingfee',
  'shippingcost',
  'deliverystatus',
  'deliverymethod',
  'deliveryfee',
  'billingcycle',
  'billingstatus',
  'customerid',
  'userid',
  'contactid',
]);

/** Safe non-PII structural keys allowed inside a person/delivery/contact object; all other child keys fail closed. */
const SAFE_PERSON_CHILD_KEYS = new Set([
  'id',
  'type',
  'status',
  'verified',
  'count',
  'createdat',
  'updatedat',
  'countrycode',
  'currency',
]);

const EMAIL_VALUE_PATTERN = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi;
const CARD_VALUE_PATTERN = /(?<!\+)(?<!\d)(?:\d[ -]?){13,19}(?!\d)/g;
const PHONE_VALUE_PATTERN =
  /(?:\+\d{1,3}[\s.-]?(?:\(\d{1,4}\)[\s.-]?)?(?:\d[\s.-]?){7,12}\d|\b0\d{2,3}[\s-]\d{3}[\s-]\d{3,4}\b|\(\d{3}\)[\s.-]?\d{3}[\s.-]?\d{4}|(?<![A-Z0-9-])0[789][01]\d{8}(?!\d)|(?<![A-Z0-9-])0\d{10}(?!\d))/g;

function normalizeKey(key: string): string {
  return key.toLowerCase().replace(/[^a-z0-9]/g, '');
}

function splitKeyTokens(key: string): string[] {
  return key
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
}

function isSensitiveKey(key: string, inPersonContext: boolean): boolean {
  const normalized = normalizeKey(key);
  if (SAFE_OPERATIONAL_KEYS.has(normalized)) return false;
  const tokens = splitKeyTokens(key);
  if (tokens.some((tok) => SENSITIVE_TOKEN_KEYS.has(tok))) return true;
  if (inPersonContext && !SAFE_PERSON_CHILD_KEYS.has(normalized)) {
    return true;
  }
  if (
    normalized.endsWith('name') &&
    !SAFE_NON_PERSON_NAME_KEYS.has(normalized)
  ) {
    return true;
  }
  return SENSITIVE_KEY_SUBSTRINGS.some((sub) => normalized.includes(sub));
}

function isPersonContextKey(key: string): boolean {
  const normalized = normalizeKey(key);
  if (SAFE_OPERATIONAL_KEYS.has(normalized)) return false;
  return PERSON_CONTEXT_KEY_SUBSTRINGS.some((sub) => normalized.includes(sub));
}

function scrubFreeTextPii(value: string): string {
  return value
    .replace(EMAIL_VALUE_PATTERN, '[REDACTED_EMAIL]')
    .replace(CARD_VALUE_PATTERN, '[REDACTED_NUMBER]')
    .replace(PHONE_VALUE_PATTERN, '[REDACTED_PHONE]');
}

function transformValue(
  value: unknown,
  policy: Exclude<DataExposurePolicy, 'full'>,
  depth = 0,
  inPersonContext = false
): unknown {
  if (value === null || value === undefined) return value;
  if (depth > MAX_TRAVERSAL_DEPTH) {
    return '[REDACTED_DEPTH_LIMIT]';
  }
  if (typeof value === 'string') {
    return inPersonContext ? '[REDACTED]' : scrubFreeTextPii(value);
  }
  if (value instanceof Date) {
    return value.toISOString();
  }
  if (Array.isArray(value)) {
    if (policy === 'summary_only') {
      return { count: value.length };
    }
    return value.map((entry) =>
      transformValue(entry, policy, depth + 1, inPersonContext)
    );
  }
  if (typeof value !== 'object') return value;

  if (policy === 'summary_only' && depth >= 1) {
    return {
      summarized: true,
      keys: Object.keys(value as Record<string, unknown>).length,
    };
  }

  const out: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
    if (isSensitiveKey(key, inPersonContext)) {
      out[key] = '[REDACTED]';
      continue;
    }
    if (policy === 'summary_only' && Array.isArray(val)) {
      out[key] = { count: val.length };
      continue;
    }
    const isPersonKey = isPersonContextKey(key);
    if (isPersonKey && typeof val === 'string') {
      out[key] = '[REDACTED]';
      continue;
    }
    if (isPersonKey && Array.isArray(val)) {
      out[key] = val.map((entry) =>
        typeof entry === 'string'
          ? '[REDACTED]'
          : transformValue(entry, policy, depth + 1, true)
      );
      continue;
    }
    const childPersonContext =
      inPersonContext && SAFE_PERSON_CHILD_KEYS.has(normalizeKey(key))
        ? false
        : inPersonContext || isPersonKey;
    out[key] = transformValue(val, policy, depth + 1, childPersonContext);
  }
  return out;
}

/**
 * Enforces the capability's declared `DataExposurePolicy` on returned data
 * before leaving the Universal Execution Gateway. Redacts sensitive keys,
 * scrubs pattern-based free-text PII (emails, phones, card numbers), collapses
 * nested arrays and nested detail objects under `summary_only`, and fails
 * closed past depth 8. Note: free-text scrubbing is pattern-based; handlers on
 * `redacted_pii`/`summary_only` surfaces should project structured non-PII fields.
 */
export function applyOutputExposurePolicy<T>(
  data: T,
  policy: DataExposurePolicy
): T {
  if (policy === 'full') return data;
  return transformValue(data, policy) as T;
}
