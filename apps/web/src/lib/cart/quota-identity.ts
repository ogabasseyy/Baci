import {
  CART_CLIENT_CREDENTIAL_HEADER,
  isValidCartClientCredential,
} from '@baci/shared/cart';
import type { NextRequest } from 'next/server';
import { getTrustedClientIdentifier } from '@/lib/rate-limit';
import { recordQuotaDenial } from './quota-denial-telemetry';
import {
  type CartQuotaOperation,
  type CartQuotaResult,
  checkCartQuota,
  hashSubject,
} from './request-quota';
import {
  type CartQuotaRequestContext,
  createCartQuotaRequestContext,
} from './request-quota-context';

/**
 * Quota identity for anonymous cart operations.
 *
 * When the client presents a well-formed client credential, budgets
 * key on a hash of it: shoppers behind shared egress (carrier NAT,
 * corporate proxies, Cloudflare) hold independent budgets, and one
 * shopper keeps one budget as their network address changes. The
 * credential is a quota key only — it never authenticates anything;
 * cart access stays on server-issued proofs and grants.
 *
 * Clients without a credential (older app versions) keep the legacy
 * trusted network identity, so this is fully backward compatible.
 */
export function getCartQuotaClientIdentity(
  request: NextRequest,
  merchantId: string
): string {
  const credential = request.headers.get(CART_CLIENT_CREDENTIAL_HEADER);
  if (isValidCartClientCredential(credential)) {
    // Salted per merchant and lowercased before hashing: UUID hex
    // case is not identity (case rotation must not multiply
    // buckets), and the stored hash must not be joinable across
    // merchants by anyone with quota-key visibility.
    return `client-credential:${hashSubject(
      `${merchantId}:${credential.toLowerCase()}`
    )}`;
  }
  return getTrustedClientIdentifier(request);
}

export type AnonymousCartQuotaOperation =
  | 'bootstrap'
  | 'create'
  | 'handoff_preview';

export const CART_BOOTSTRAP_PRE_RESOLUTION_SCOPE = 'pre-resolution';
export const CART_HANDOFF_PREVIEW_SCOPE = 'handoff-preview';
const HANDOFF_PREVIEW_TOKEN_PATTERN = /^ch1\.\S{3,2044}$/;

type AnonymousQuotaIdentity =
  | 'credential'
  | 'missing_credential'
  | 'invalid_credential'
  | 'network_backstop';

const NETWORK_BACKSTOP_OPERATION: Record<
  AnonymousCartQuotaOperation,
  CartQuotaOperation
> = {
  bootstrap: 'bootstrap_network_backstop',
  create: 'create_network_backstop',
  handoff_preview: 'handoff_preview_network_backstop',
};

/**
 * Anonymous quota check with a non-rotatable bound.
 *
 * The credential is client-minted: shape validation cannot stop a
 * script from rotating it per request to mint fresh budgets. So a
 * credential-keyed check is always paired with a network-identity
 * backstop at a multiple of the primary limit (see
 * NETWORK_BACKSTOP_MULTIPLIER): per-shopper fairness comes from the
 * credential budget, while total anonymous volume from one network
 * stays bounded no matter how often the header changes.
 *
 * Without a valid credential this is exactly the legacy behavior:
 * one network-identity check at the primary limit.
 */
export async function checkAnonymousCartQuota(
  request: NextRequest,
  input: { merchantId: string; operation: AnonymousCartQuotaOperation },
  requestContext?: CartQuotaRequestContext
): Promise<CartQuotaResult> {
  const recordDenial = (
    result: CartQuotaResult,
    identity: AnonymousQuotaIdentity
  ): CartQuotaResult => {
    if (!result.allowed && process.env.NODE_ENV === 'production') {
      // Only fixed categories are logged: no IP, credential, merchant or key.
      recordQuotaDenial({
        operation: input.operation,
        identity,
        scope:
          input.merchantId === CART_BOOTSTRAP_PRE_RESOLUTION_SCOPE ||
          input.merchantId === CART_HANDOFF_PREVIEW_SCOPE
            ? 'pre_resolution'
            : 'merchant',
        degraded: result.degraded,
      });
    }
    return result;
  };
  const quotaContext =
    requestContext ??
    createCartQuotaRequestContext(
      input.operation === 'bootstrap' ? 'available' : 'required'
    );
  const credential = request.headers.get(CART_CLIENT_CREDENTIAL_HEADER);
  const validCredential = isValidCartClientCredential(credential);
  const handoffPreviewToken =
    !validCredential && input.operation === 'handoff_preview'
      ? (request.headers.get('x-handoff-token')?.trim() ?? '')
      : '';
  const hasHandoffPreviewToken =
    handoffPreviewToken.length > 0 &&
    HANDOFF_PREVIEW_TOKEN_PATTERN.test(handoffPreviewToken);
  if (!validCredential && !hasHandoffPreviewToken) {
    return recordDenial(
      await checkCartQuota(
        {
          ...input,
          subject: getTrustedClientIdentifier(request),
        },
        quotaContext
      ),
      credential === null ? 'missing_credential' : 'invalid_credential'
    );
  }
  // Backstop first: a denied network must not consume credential
  // budget, and — critically while the quota store is degraded to
  // the bounded per-instance memory store — rotation from one
  // network stops creating new credential entries once its backstop
  // trips, so one host cannot poison the fallback capacity that
  // legitimate shoppers on the instance need.
  const backstopQuota = await checkCartQuota(
    {
      merchantId: input.merchantId,
      operation: NETWORK_BACKSTOP_OPERATION[input.operation],
      subject: getTrustedClientIdentifier(request),
    },
    quotaContext
  );
  if (!backstopQuota.allowed)
    return recordDenial(backstopQuota, 'network_backstop');
  if (backstopQuota.degraded) {
    // The shared store is down and counters live in bounded
    // per-instance memory (4,096 entries). Per-credential counters
    // would let distinct shoppers — or one rotating host — exhaust
    // that capacity and deny every new shopper on the instance.
    // While degraded, the network identity (already counted by the
    // backstop, at its reduced degraded ceiling for bootstrap) is
    // the identity; per-credential fairness resumes when the shared store does.
    return backstopQuota;
  }
  const primarySubject = validCredential
    ? getCartQuotaClientIdentity(request, input.merchantId)
    : `handoff-token:${hashSubject(`${input.merchantId}:${handoffPreviewToken}`)}`;
  const credentialQuota = await checkCartQuota(
    {
      ...input,
      // Single derivation: the enforced subject is exactly the tested
      // identity (prefix, lowercasing, hashing live in one place).
      subject: primarySubject,
    },
    quotaContext,
    { skipMemoryFallback: input.operation === 'bootstrap' }
  );
  if (credentialQuota.degraded && input.operation === 'bootstrap') {
    // A partial outage after a healthy backstop still needs the reduced
    // network budget; rotating credentials must not create memory entries.
    return recordDenial(
      await checkCartQuota(
        {
          merchantId: input.merchantId,
          operation: NETWORK_BACKSTOP_OPERATION.bootstrap,
          subject: getTrustedClientIdentifier(request),
        },
        quotaContext
      ),
      'network_backstop'
    );
  }
  return recordDenial(credentialQuota, 'credential');
}
