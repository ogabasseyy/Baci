import 'server-only';
import { getJumiaBaseUrl } from './helpers';
import { parseBoundedUniqueJumiaJson } from './jumia-bounded-unique-json';
import { createJumiaDeadlineClock } from './jumia-deadline-clock';
import {
  discardJumiaPreflightBody,
  readBoundedJumiaPreflightText,
} from './jumia-preflight-bounded-json';
import { reserveJumiaRequestSlot } from './jumia-quota-client';
import { sendJumiaSingleHttpsAttempt } from './jumia-single-https-attempt';
import type {
  JumiaOperationalShopCredential,
  readJumiaOperationalShops,
} from './web-operational-shops-transport';
import {
  type Identity,
  lookup,
  sameScope,
  selectVariation,
  stockPage,
} from './web-stock-target-proof-shapes';

type Observation = NonNullable<
  Awaited<ReturnType<typeof readJumiaOperationalShops>>
>;
type Budget = {
  signal: AbortSignal;
  remaining: () => number;
  aborted: Promise<null>;
};

async function readPage(
  url: string,
  token: string,
  { signal, remaining, aborted }: Budget
): Promise<unknown> {
  const start = performance.now();
  const budget = remaining();
  if (!budget) return null;
  const init: RequestInit = {
    method: 'GET',
    redirect: 'error',
    cache: 'no-store',
    signal,
    headers: { authorization: `Bearer ${token}`, accept: 'application/json' },
  };
  const permit = await Promise.race([
    reserveJumiaRequestSlot({
      deadline: start + budget,
      signal,
      isCurrent: () => remaining() > 0,
    }),
    aborted,
  ]);
  if (!permit || !remaining() || permit.consume() !== true || !remaining())
    return null;
  const attempt = sendJumiaSingleHttpsAttempt(url, init).then((response) => {
    if (remaining()) return response;
    discardJumiaPreflightBody(response.body);
    return null;
  });
  const response = await Promise.race([attempt, aborted]);
  const mime = response?.headers
    .get('content-type')
    ?.split(';')[0]
    ?.trim()
    .toLowerCase();
  if (
    !response ||
    !remaining() ||
    response.status !== 200 ||
    response.redirected ||
    response.url !== url ||
    response.headers.has('content-range') ||
    mime !== 'application/json'
  ) {
    discardJumiaPreflightBody(response?.body);
    return null;
  }
  const raw = await readBoundedJumiaPreflightText(response, signal, remaining);
  if (raw.kind !== 'read' || !remaining()) return null;
  const parsed = parseBoundedUniqueJumiaJson(raw.text);
  return parsed && remaining() ? parsed.body : null;
}

function observationDeadline(
  identity: Identity,
  observation: Observation,
  now: number
) {
  const { observedAt, expiresAt, stockMarketplace, orderCountries } =
    observation;
  const market = identity.marketplace;
  if (
    observation.leaseId !== identity.observationId ||
    observation.shopId !== identity.scope.shopId ||
    !sameScope(identity.scope, observation.scope) ||
    !stockMarketplace ||
    stockMarketplace.marketplaceKey !== market.marketplaceKey ||
    stockMarketplace.countryCode !== market.countryCode ||
    !Array.isArray(orderCountries) ||
    orderCountries.length !== 1 ||
    orderCountries[0] !== market.countryCode ||
    !Number.isSafeInteger(observedAt) ||
    !Number.isSafeInteger(expiresAt) ||
    observedAt > now ||
    expiresAt <= now ||
    expiresAt - observedAt > 10_000
  )
    return 0;
  return expiresAt;
}

type Input = Readonly<{
  selection: Identity &
    Readonly<{ isCurrent: (identity: Identity) => boolean }>;
  credential: JumiaOperationalShopCredential;
  observation: Observation;
  signal: AbortSignal;
}>;

/** Read correlation only. The trusted adapter supplies a separate lookup
 * lease and sealed singleton Shops observation, never a caller flag.
 * These results cannot stamp a source approval or authorize a stock POST. */
export async function readJumiaStockTargetCorrelation({
  selection,
  credential,
  observation,
  signal: caller,
}: Input) {
  const now = createJumiaDeadlineClock();
  const controller = new AbortController();
  const signal = AbortSignal.any([caller, controller.signal]);
  const aborted = Promise.withResolvers<null>();
  const stop = () => aborted.resolve(null);
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const { isCurrent, ...requested } = selection;
    const parsed = lookup.safeParse(requested);
    if (signal.aborted || !parsed.success || typeof isCurrent !== 'function')
      return null;
    const identity = Object.freeze(parsed.data);
    const { marketplace: market, scope: grant, sellerSku } = identity;
    Object.freeze(grant);
    Object.freeze(market);
    const { tokenExpiresAt, accessToken } = credential;
    if (
      !sameScope(grant, credential.scope) ||
      !Number.isSafeInteger(tokenExpiresAt) ||
      typeof accessToken !== 'string' ||
      accessToken.length > 8192 ||
      !/^[A-Za-z0-9._~+/-]+=*$/u.test(accessToken) ||
      (grant.connectionType === 'self_authorization' &&
        (grant.marketplaceKey !== market.marketplaceKey ||
          grant.countryCode !== market.countryCode))
    )
      return null;
    const deadline = Math.min(
      identity.expiresAt,
      tokenExpiresAt,
      observationDeadline(identity, observation, now())
    );
    const remaining = () => {
      if (signal.aborted || now() >= deadline) return 0;
      try {
        return isCurrent(identity) === true && !signal.aborted
          ? Math.max(0, deadline - now())
          : 0;
      } catch {
        return 0;
      }
    };
    const budget = remaining();
    if (!budget) return null;
    signal.addEventListener('abort', stop, { once: true });
    timer = setTimeout(() => controller.abort(), Math.ceil(budget));
    const wire = { signal, remaining, aborted: aborted.promise };
    const origin = getJumiaBaseUrl(grant.environment);
    const productQuery = new URLSearchParams({
      shopId: grant.shopId,
      sellerSku,
      size: '100',
    });
    const product = await readPage(
      `${origin}/catalog/products?${productQuery}`,
      accessToken,
      wire
    );
    const candidate = selectVariation(product, identity);
    if (!candidate || !remaining()) return null;
    const stockQuery = new URLSearchParams({
      productSids: candidate.variationSid,
      size: '100',
    });
    const rawStock = await readPage(
      `${origin}/catalog/stock?${stockQuery}`,
      accessToken,
      wire
    );
    const stock = stockPage.safeParse(rawStock);
    if (!stock.success || !remaining()) return null;
    const [exact] = stock.data.products;
    const observedAt = Math.floor(now());
    if (
      exact.id !== candidate.variationSid ||
      exact.sellerSku !== sellerSku ||
      observedAt >= deadline
    )
      return null;
    return Object.freeze({
      kind: 'stock-target-read-correlation' as const,
      lookupId: identity.lookupId,
      observationId: identity.observationId,
      scope: grant,
      sellerSku,
      marketplace: market,
      ...candidate,
      observedAt,
      expiresAt: deadline,
    });
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', stop);
    controller.abort();
  }
}
