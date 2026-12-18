import 'server-only';
import { Buffer } from 'node:buffer';
import { JumiaProductsResponseSchema } from '@/schemas/jumia/catalog';
import { getJumiaBaseUrl, type JumiaEnvironment } from './helpers';
import { attemptedJumiaPreflightFailure as attempted } from './jumia-preflight-attempt-failure';
import {
  discardJumiaPreflightBody as discard,
  readBoundedJumiaPreflightJson,
} from './jumia-preflight-bounded-json';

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
      reason: 'binding' | 'deadline' | 'used' | 'admission';
    }>
  | ReturnType<typeof attempted>;
type Reply = { kind: 'success'; body: unknown } | Failure;
const MAX_TIMER_MS = 2_147_483_647;

function exactText(value: unknown, maxBytes: number): value is string {
  return (
    typeof value === 'string' &&
    value.trim().length > 0 &&
    !value.includes('\0') &&
    Buffer.byteLength(value) <= maxBytes &&
    Buffer.from(value).toString() === value
  );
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
): (query: Query, budget: Budget, admit: () => boolean) => Promise<Reply> {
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
    return async () => ({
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

  return async (query, budget, admit) => {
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
    const remaining = () => {
      const now = performance.now();
      if (
        !(signal instanceof AbortSignal) ||
        signal.aborted ||
        !Number.isFinite(deadline) ||
        !Number.isFinite(now) ||
        now < 0 ||
        now < lastNow ||
        now >= deadline ||
        deadline - now > MAX_TIMER_MS
      ) {
        return 0;
      }
      lastNow = now;
      return deadline - now;
    };
    if (!remaining()) {
      return {
        kind: 'temporary-failure',
        phase: 'not-sent',
        reason: 'deadline',
      };
    }

    const options: RequestInit = {
      method: 'GET',
      // Do not follow redirects, but keep their status distinguishable from
      // retryable fetch rejections.
      redirect: 'manual',
      cache: 'no-store',
      signal,
      headers: {
        Authorization: `Bearer ${accessToken}`,
        Accept: 'application/json',
      },
    };
    used = true;
    let allowed: boolean;
    try {
      allowed = admit() === true;
    } catch {
      allowed = false;
    }
    if (!allowed) {
      return {
        kind: 'temporary-failure',
        phase: 'not-sent',
        reason: 'admission',
      };
    }
    let response: Response;
    try {
      response = await send(requestUrl, options);
    } catch {
      return attempted(remaining() ? 'transport' : 'deadline');
    }
    if (!remaining()) {
      discard(response?.body);
      return attempted('deadline');
    }
    const exactResponse =
      response &&
      !response.redirected &&
      (!response.url || response.url === requestUrl);
    if (!exactResponse || response.status !== 200) {
      discard(response?.body);
      return attempted('upstream', exactResponse ? response : undefined);
    }

    const read = await readBoundedJumiaPreflightJson(
      response,
      signal,
      remaining
    );
    if (read.kind !== 'json') return attempted(read.kind);
    if (!remaining()) return attempted('deadline');
    const result = JumiaProductsResponseSchema.safeParse(read.body);
    if (!remaining()) return attempted('deadline');
    return result.success
      ? { kind: 'success', body: result.data }
      : attempted('malformed');
  };
}
