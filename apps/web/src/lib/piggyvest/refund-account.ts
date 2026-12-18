import 'server-only';
import { createHmac } from 'node:crypto';
import { z } from 'zod';
import { piggyvestCustomerLookupSchema } from '@/schemas/piggyvest-customer-lookup';
import { piggyvestRequest } from './client';
import type { PrimaryWalletIntentScope } from './primary-wallet-onboarding.types';
import { primaryWalletOnboardingFingerprints } from './primary-wallet-onboarding-fingerprint';
import { getPrimaryWalletProviderOrigin } from './primary-wallet-provider-origin';

export function refundAccountDigest(
  secret: string,
  scope: PrimaryWalletIntentScope,
  bank: string,
  account: string
) {
  return digest(
    secret,
    'refund-account',
    scope.integrationId,
    scope.customerId,
    bank,
    account
  );
}

export function refundConfig(
  environment: 'staging' | 'production',
  env: Record<string, string | undefined> = process.env
) {
  const key = env.PAYSTACK_SECRET_KEY;
  if (
    environment === 'staging' &&
    env.REFUND_ACCOUNT_VERIFICATION === 'test' &&
    key?.startsWith('sk_test_')
  )
    return key;
  if (
    environment === 'production' &&
    env.VERCEL_ENV === 'production' &&
    env.REFUND_ACCOUNT_VERIFICATION === 'live' &&
    key?.startsWith('sk_live_')
  )
    return key;
  return null;
}

const name = z
  .string()
  .trim()
  .min(1)
  .max(80)
  .regex(/^[\p{L}\p{M} ’'-]+$/u);
export const verificationInput = z.strictObject({
  bank: z.string().regex(/^[0-9A-Za-z]{2,12}$/),
  account: z.string().regex(/^\d{10}$/),
  first: name,
  last: name,
  bvn: z.string().regex(/^\d{11}$/),
  consent: z.literal(true),
});
type Input = z.infer<typeof verificationInput>;
type Config = { key: string; secret: string; scope: PrimaryWalletIntentScope };
const digest = (secret: string, ...parts: string[]) =>
  createHmac('sha256', secret).update(JSON.stringify(parts)).digest('hex');
const mask = (value: string) => value.slice(0, 3) + value.slice(-3);
const code = z.string().regex(/^CUS_[a-zA-Z0-9]{1,100}$/);
const identification = z.object({
  event: z.enum([
    'customeridentification.success',
    'customeridentification.failed',
  ]),
  data: z.object({
    customer_code: code,
    identification: z.object({
      country: z.literal('NG'),
      type: z.literal('bank_account'),
      bank_code: verificationInput.shape.bank,
      account_number: z.string().regex(/^\d{3}(?:\*{4}|\d{4})\d{3}$/),
      bvn: z.string().regex(/^\d{3}(?:\*{5}|\d{5})\d{3}$/),
    }),
  }),
});

export function parseIdentification(body: unknown, secret: string) {
  const result = identification.safeParse(body);
  if (!result.success) return null;
  const { data, event } = result.data;
  const id = data.identification;
  return {
    customer: data.customer_code,
    state: event === 'customeridentification.success' ? 'verified' : 'failed',
    match: digest(
      secret,
      'refund-event',
      id.bank_code,
      mask(id.account_number),
      mask(id.bvn)
    ),
  };
}

// No provider responses, customer details or raw errors in logs or client errors.
async function provider(key: string, path: string, body: object) {
  const response = await fetch(`https://api.paystack.co/customer${path}`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${key}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
    cache: 'no-store',
    redirect: 'error',
    signal: AbortSignal.timeout(10000),
  });
  if (!response.ok) throw new Error('Verification unavailable');
  return z
    .object({ status: z.literal(true), data: z.unknown().optional() })
    .parse(await response.json()).data;
}
// Keep contact details out of the general customer lookup. Only this
// server-side check needs the original values to reproduce the wallet proof.
const listingPage = piggyvestCustomerLookupSchema.shape.paginatedPayload;
const signupContact = listingPage.shape.edges.element.extend({
  email: z.email(),
  name: z.string().min(1).max(200),
  phone: z.string().min(7).max(20),
});
const signupListing = z.object({
  paginatedPayload: listingPage.extend({
    edges: z.array(z.unknown()).max(20),
  }),
});
export async function lookupRefundIdentity(
  token: string,
  scope: PrimaryWalletIntentScope
) {
  const identifier = `baci:${scope.integrationId}:${scope.customerId}`;
  const { paginatedPayload: page } = await piggyvestRequest(
    { token, baseUrl: getPrimaryWalletProviderOrigin(scope.environment) },
    signupListing,
    '/api/v1/customers',
    { query: { third_party_identifier: identifier } }
  );
  if (page.pageInfo.hasNextPage || page.edges.length !== 1) return null;
  const parsed = signupContact.safeParse(page.edges[0]);
  if (!parsed.success || parsed.data.third_party_identifier !== identifier)
    return null;
  const { id, email, name, phone } = parsed.data;
  return { providerId: id, email, name, phone };
}

export async function startVerification(
  { key, secret, scope }: Config,
  identity: {
    providerId: string;
    contactEmail: string;
    email: string;
    name: string;
    phone: string;
  },
  input: Input,
  store: (
    command: Record<string, string>
  ) => Promise<{ state: string; tail?: string }>
) {
  const { bank, account, bvn, first, last } = input;
  const email = identity.contactEmail.toLowerCase();
  const fingerprint = (phone: string) =>
    primaryWalletOnboardingFingerprints({
      key: secret,
      scope,
      identity: {
        email: identity.email.toLowerCase(),
        name: identity.name.normalize('NFKC'),
        phone,
        bvn,
        third_party_identifier: `baci:${scope.integrationId}:${scope.customerId}`,
      },
    });
  // PiggyVest can return 234… for a number originally sent as 0… or +234….
  // Check all representations of the same number within one BVN attempt.
  const national = /^(?:0|[+]?234)([0-9]{10})$/.exec(identity.phone)?.[1];
  const local = national && fingerprint(`0${national}`);
  const international = national && fingerprint(`+234${national}`);
  const digits = national && fingerprint(`234${national}`);
  const claim = await store({
    action: 'claim',
    providerId: identity.providerId,
    ...(digits || fingerprint(identity.phone)),
    ...(local && { localCurrent: local.current, localLegacy: local.legacy }),
    ...(international && {
      internationalCurrent: international.current,
      internationalLegacy: international.legacy,
    }),
    bank,
    tail: account.slice(-3),
    account: refundAccountDigest(secret, scope, bank, account),
    match: digest(secret, 'refund-event', bank, mask(account), mask(bvn)),
  });
  if (claim.state !== 'claimed') return claim;
  // Uncertain dispatches stay reserved until reconciled, including timeouts.
  const customer = z
    .object({ customer_code: code, email: z.email() })
    .parse(await provider(key, '', { email }));
  if (customer.email.toLowerCase() !== email)
    throw new Error('Verification unavailable');
  const bound = await store({
    action: 'bind',
    customer: customer.customer_code,
  });
  if (bound.state !== 'bound') return { state: 'review' };
  await provider(key, `/${customer.customer_code}/identification`, {
    country: 'NG',
    type: 'bank_account',
    account_number: account,
    bank_code: bank,
    bvn,
    first_name: first,
    last_name: last,
  });
  return { state: 'pending', tail: account.slice(-3) };
}
