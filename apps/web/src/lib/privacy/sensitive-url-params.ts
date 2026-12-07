/**
 * Query-string parameters that carry order-access tokens or shopper details.
 * Browser ad/analytics scripts read the page address, so these names must
 * never stay in the address bar (see private-url-param-stash.ts).
 *
 * Deliberately NOT listed: payment-provider references (`reference`,
 * `credpalRef`, Klump `transaction_id` / `tx_ref` / `id`) and `orderId`. They
 * are provider or order identifiers that the callback flows match on, not
 * credentials or personal data, and removing them would break those flows.
 */
export const SENSITIVE_URL_PARAM_NAMES = [
  'token',
  'trackingToken',
  'tracking_token',
  'tracking-token',
  'payForMeToken',
  'pay_for_me_token',
  'pay-for-me-token',
  'email',
  'customerEmail',
  'customer_email',
  'customer-email',
  'phone',
  'customerPhone',
  'customer_phone',
  'customer-phone',
  // Bare `name` and `next` are broad on purpose: the hooked pages receive shopper
  // names and post-login redirect targets under exactly these keys. A stripped
  // value is restored from the per-tab stash on reload but is not kept when the
  // link is shared or opened in another tab, which is intended for personal data.
  'name',
  'customerName',
  'customer_name',
  'customer-name',
  'payerName',
  'payer_name',
  'payer-name',
  // Redirect targets can embed a token (`?redirect=/receipts/claim/<token>`).
  // Every read of them on the pages that use usePrivateSearchParams goes
  // through that hook, so the value is moved out of the address bar too.
  'redirect',
  'redirectTo',
  'redirect_to',
  'next',
  'returnTo',
  'return_to',
  'callbackUrl',
] as const;

const SENSITIVE_LOWERCASE = new Set(
  SENSITIVE_URL_PARAM_NAMES.map((name) => name.toLowerCase())
);

export type PrivateEntry = [name: string, value: string];

export function isSensitiveUrlParam(name: string): boolean {
  return SENSITIVE_LOWERCASE.has(name.toLowerCase());
}

/**
 * Splits a query string into the sensitive entries and the remaining query.
 * `publicSearch` has no leading `?` and keeps the order of the other params.
 */
export function partitionSensitiveSearch(search: string): {
  privateEntries: PrivateEntry[];
  publicSearch: string;
} {
  // URLSearchParams drops one leading `?` itself; stripping another would eat
  // a `?` that belongs to a public parameter name (`??view=a`).
  const params = new URLSearchParams(search);
  const privateEntries: PrivateEntry[] = [];
  const publicParams = new URLSearchParams();
  for (const [name, value] of params) {
    if (isSensitiveUrlParam(name)) {
      privateEntries.push([name, value]);
    } else {
      publicParams.append(name, value);
    }
  }
  return { privateEntries, publicSearch: publicParams.toString() };
}

/** Order-independent form of a query string, for equality checks. */
export function canonicalSearch(search: string | URLSearchParams): string {
  const params = new URLSearchParams(search);
  params.sort();
  return params.toString();
}
