export const PAY_FOR_ME_LINK_EXPIRY_DAYS = 3;
export const PAY_FOR_ME_MAX_PAYER_NAME_LENGTH = 100;
export const PAY_FOR_ME_MAX_NOTE_LENGTH = 300;
export const PAY_FOR_ME_TOKEN_REGEX = /^[A-Za-z0-9_-]{24,128}$/;
export const KORAPAY_SUPPORTED_CURRENCIES = [
  'NGN',
  'KES',
  'GHS',
  'ZAR',
  'XAF',
  'XOF',
] as const;

const KORAPAY_CURRENCY_SET = new Set<string>(KORAPAY_SUPPORTED_CURRENCIES);

const SIMPLE_EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function isKorapaySupportedCurrency(currency?: string | null): boolean {
  const normalized = (currency ?? '').trim().toUpperCase();
  return normalized.length > 0 && KORAPAY_CURRENCY_SET.has(normalized);
}

/**
 * Returns true when a request hostname is a shared/platform/local host rather
 * than a merchant's custom storefront domain (e.g. `api.usebaci.com` used by
 * mobile clients, `usebaci.com`, `*.usebaci.com`, `localhost`, `*.vercel.app`).
 */
export function isReservedPlatformStorefrontHost(
  hostname?: string | null,
  rootDomain = 'usebaci.com'
): boolean {
  const cleanHost = (hostname ?? '').trim().toLowerCase().split(':')[0] ?? '';
  const cleanRoot = rootDomain.trim().toLowerCase();
  if (!cleanHost) return true;
  return (
    cleanHost === 'localhost' ||
    cleanHost === '127.0.0.1' ||
    cleanHost === '::1' ||
    cleanHost.endsWith('.localhost') ||
    cleanHost.endsWith('.vercel.app') ||
    cleanHost === cleanRoot ||
    cleanHost.endsWith(`.${cleanRoot}`)
  );
}

export function isValidPayForMeToken(value: unknown): value is string {
  return typeof value === 'string' && PAY_FOR_ME_TOKEN_REGEX.test(value.trim());
}

export function isValidOptionalPayerEmail(value?: string | null): boolean {
  if (!value) return true;
  const trimmed = value.trim();
  if (!trimmed) return true;
  return trimmed.length <= 254 && SIMPLE_EMAIL_REGEX.test(trimmed);
}

/**
 * Formats a requester's display name for public Pay-for-Me headers without
 * disclosing email addresses, phone numbers, or full legal identifiers.
 * Example: "Bassey Okon" -> "Bassey O." ; "Ada" -> "Ada".
 */
export function formatPayForMeRequesterDisplayName(
  fullName?: string | null
): string {
  const cleaned = (fullName ?? '')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (
    !cleaned ||
    cleaned.includes('@') ||
    cleaned.replace(/\D/g, '').length >= 6 ||
    /^[\d\s+().-]+$/.test(cleaned)
  ) {
    return 'Someone';
  }
  const parts = cleaned.split(' ').filter(Boolean);
  if (parts.length === 1) {
    return parts[0].slice(0, 40);
  }
  const firstName = parts[0].slice(0, 40);
  const lastInitial = parts[parts.length - 1]?.charAt(0).toUpperCase();
  return lastInitial ? `${firstName} ${lastInitial}.` : firstName;
}

export function buildPayForMePath(
  token: string,
  basePath?: string | null
): string {
  const normalizedBase =
    basePath && basePath !== '/' ? basePath.replace(/\/+$/, '') : '';
  return `${normalizedBase}/pay-for-me/${encodeURIComponent(token.trim())}`;
}

export interface BuildPayForMeUrlInput {
  token: string;
  origin?: string | null;
  basePath?: string | null;
  customDomain?: string | null;
  merchantSlug?: string | null;
  rootDomain?: string | null;
}

export function buildPayForMeUrl({
  token,
  origin,
  basePath,
  customDomain,
  merchantSlug,
  rootDomain = 'usebaci.com',
}: BuildPayForMeUrlInput): string {
  const cleanToken = encodeURIComponent(token.trim());
  const cleanOrigin = origin?.trim().replace(/\/+$/, '');
  if (cleanOrigin && /^https?:\/\//i.test(cleanOrigin)) {
    return `${cleanOrigin}${buildPayForMePath(token, basePath)}`;
  }

  const cleanCustomDomain = customDomain
    ?.trim()
    .replace(/^https?:\/\//i, '')
    .replace(/\/+$/, '');
  if (cleanCustomDomain) {
    return `https://${cleanCustomDomain}/pay-for-me/${cleanToken}`;
  }

  const cleanSlug = merchantSlug?.trim().toLowerCase();
  const cleanRoot = (rootDomain ?? 'usebaci.com')
    .trim()
    .replace(/^https?:\/\//i, '')
    .replace(/\/+$/, '');
  if (cleanSlug) {
    return `https://${cleanSlug}.${cleanRoot}/pay-for-me/${cleanToken}`;
  }

  return `https://${cleanRoot}/pay-for-me/${cleanToken}`;
}

export interface BuildPayForMeShareMessageInput {
  amountText: string;
  linkUrl: string;
  note?: string | null;
  payerName?: string | null;
  requesterName?: string | null;
  storeName?: string | null;
}

/**
 * Builds a PII-safe share message for WhatsApp / SMS / native Share sheets.
 */
export function buildPayForMeShareMessage({
  amountText,
  linkUrl,
  note,
  payerName,
  requesterName,
  storeName,
}: BuildPayForMeShareMessageInput): string {
  const greeting = payerName?.trim() ? `Hi ${payerName.trim()}, ` : 'Hi! ';
  const storeClause = storeName?.trim() ? ` on ${storeName.trim()}` : '';
  const requesterClause = requesterName?.trim()
    ? `${formatPayForMeRequesterDisplayName(requesterName)} requested`
    : 'I requested';
  const cleanAmount = amountText?.trim();
  const amountClause = cleanAmount ? `paying ${cleanAmount} for` : 'paying for';
  const lines = [
    `${greeting}${requesterClause} your help ${amountClause} an order${storeClause}.`,
  ];
  const cleanNote = note?.trim();
  if (cleanNote) {
    lines.push(`Note: "${cleanNote}"`);
  }
  lines.push(
    `Open this secure link to pay in full or in installments: ${linkUrl}`
  );
  return lines.join('\n\n');
}

export function buildPayForMeWhatsAppUrl(message: string): string {
  return `https://wa.me/?text=${encodeURIComponent(message)}`;
}
