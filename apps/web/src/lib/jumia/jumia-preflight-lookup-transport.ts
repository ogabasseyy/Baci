import 'server-only';
import { Buffer } from 'node:buffer';
import { JumiaProductsResponseSchema } from '@/schemas/jumia/catalog';
import { getJumiaBaseUrl, type JumiaEnvironment } from './helpers';

type Query = Readonly<{
  shopId: string;
  sellerSku: string;
  cursor: string | null;
}>;
type Destination = Readonly<{
  environment: JumiaEnvironment;
  shopId: string;
  businessClientCode: string;
}>;
type Credential = Destination & Readonly<{ accessToken: string }>;
type Budget = Readonly<{ deadline: number; signal: AbortSignal }>;
type Send = (url: string, options: RequestInit) => Promise<Response>;
type Failure =
  | Readonly<{
      kind: 'temporary-failure';
      phase: 'not-sent';
      reason: 'binding' | 'deadline' | 'used';
    }>
  | Readonly<{
      kind: 'temporary-failure';
      phase: 'attempted';
      reason: 'deadline' | 'transport' | 'upstream' | 'malformed';
    }>;
type Reply = { kind: 'success'; body: unknown } | Failure;

function exactText(value: unknown, maxBytes: number): value is string {
  return (
    typeof value === 'string' &&
    value.trim().length > 0 &&
    !value.includes('\0') &&
    Buffer.byteLength(value) <= maxBytes &&
    Buffer.from(value).toString() === value
  );
}

function attempted(
  reason: Extract<Failure, { phase: 'attempted' }>['reason']
): Failure {
  return { kind: 'temporary-failure', phase: 'attempted', reason };
}

/**
 * Binds one request to credential metadata already verified by the scheduler.
 * Retrieve Products has only shop scope; the business client is not a query
 * parameter and a response does not prove that client's identity.
 */
export function createJumiaPreflightLookupTransport(
  scope: Destination & Query,
  credential: Credential,
  send: Send
) {
  const { environment, shopId, businessClientCode, sellerSku, cursor } = scope;
  const { accessToken } = credential;
  if (
    (environment !== 'production' && environment !== 'staging') ||
    !exactText(shopId, 2048) ||
    !exactText(businessClientCode, 2048) ||
    !exactText(sellerSku, 512) ||
    (cursor !== null && !exactText(cursor, 2048)) ||
    credential.environment !== environment ||
    credential.shopId !== shopId ||
    credential.businessClientCode !== businessClientCode ||
    typeof accessToken !== 'string' ||
    accessToken.length > 8192 ||
    !/^[\w.~+/-]+=*$/.test(accessToken) ||
    typeof send !== 'function'
  ) {
    return async (_query: Query, _budget: Budget): Promise<Reply> => ({
      kind: 'temporary-failure',
      phase: 'not-sent',
      reason: 'binding',
    });
  }

  const url = new URL('/catalog/products', getJumiaBaseUrl(environment));
  url.searchParams.set('shopId', shopId);
  url.searchParams.set('sellerSku', sellerSku);
  if (cursor !== null) url.searchParams.set('token', cursor);
  const requestUrl = url.toString();
  let used = false;

  return async (query: Query, budget: Budget): Promise<Reply> => {
    if (used)
      return { kind: 'temporary-failure', phase: 'not-sent', reason: 'used' };
    if (
      query?.shopId !== shopId ||
      query.sellerSku !== sellerSku ||
      query.cursor !== cursor
    ) {
      return {
        kind: 'temporary-failure',
        phase: 'not-sent',
        reason: 'binding',
      };
    }
    const { signal, deadline } = budget;
    let lastNow = -1;
    const beforeDeadline = () => {
      const now = performance.now();
      if (
        !(signal instanceof AbortSignal) ||
        signal.aborted ||
        !Number.isFinite(deadline) ||
        !Number.isFinite(now) ||
        now < 0 ||
        now < lastNow ||
        now >= deadline
      ) {
        return false;
      }
      lastNow = now;
      return true;
    };
    if (!beforeDeadline()) {
      return {
        kind: 'temporary-failure',
        phase: 'not-sent',
        reason: 'deadline',
      };
    }

    used = true;
    let response: Response;
    try {
      // No await between the page runner consuming its permit and this send.
      response = await send(requestUrl, {
        method: 'GET',
        redirect: 'error',
        cache: 'no-store',
        signal,
        headers: {
          Authorization: `Bearer ${accessToken}`,
          Accept: 'application/json',
        },
      });
    } catch {
      return attempted(beforeDeadline() ? 'transport' : 'deadline');
    }
    if (!beforeDeadline()) return attempted('deadline');
    if (
      response?.status !== 200 ||
      response.redirected ||
      (response.url && response.url !== requestUrl)
    ) {
      return attempted('upstream');
    }

    let body: unknown;
    try {
      body = await response.json();
    } catch {
      return attempted(beforeDeadline() ? 'malformed' : 'deadline');
    }
    if (!beforeDeadline()) return attempted('deadline');
    const page = JumiaProductsResponseSchema.safeParse(body);
    if (!beforeDeadline()) return attempted('deadline');
    return page.success
      ? { kind: 'success', body: page.data }
      : attempted('malformed');
  };
}
