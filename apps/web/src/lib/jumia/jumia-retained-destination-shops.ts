import 'server-only';
import {
  type JumiaShop,
  JumiaShopsResponseSchema,
} from '@/schemas/jumia/shops';
import {
  discardJumiaPreflightBody,
  readBoundedJumiaPreflightJson,
} from './jumia-preflight-bounded-json';
import {
  createJumiaRetainedTransport,
  JumiaRetainedTransportError,
  type JumiaRetainedTransportPorts,
} from './jumia-retained-transport';
import { sendJumiaSingleHttpsAttempt } from './jumia-single-https-attempt';

const MAX_LOOKUP_MS = 30_000;

export type RetainedDestinationShopsOptions = Readonly<{
  /** Explicit trusted environment, never the request's URL or parameters. */
  environment: string | undefined;
  signal: AbortSignal;
  reserveVendorSlot: JumiaRetainedTransportPorts['reserveVendorSlot'];
}>;

/** Only the already-authorized client's current bearer can reach this GET. */
export async function getJumiaRetainedDestinationShops(
  loaded: JumiaRetainedTransportPorts['connection'],
  accessToken: string | null,
  expiresAt: number | undefined,
  options: RetainedDestinationShopsOptions
): Promise<JumiaShop[]> {
  if (
    (options.environment !== 'production' &&
      options.environment !== 'staging') ||
    options.environment !== loaded.environment ||
    !loaded.shopId ||
    loaded.shopId === 'oauth'
  ) {
    throw new JumiaRetainedTransportError({
      phase: 'not-sent',
      reason: 'binding',
    });
  }

  // Sample monotonic time first so pauses or wall-clock rollbacks cannot
  // extend the lifetime of the already loaded credential.
  let last = performance.now();
  const wall = Date.now();
  if (
    !accessToken ||
    expiresAt === undefined ||
    !Number.isSafeInteger(expiresAt) ||
    !Number.isSafeInteger(wall) ||
    wall < 0 ||
    !Number.isFinite(last) ||
    last < 0 ||
    expiresAt <= wall
  ) {
    throw new JumiaRetainedTransportError({
      phase: 'not-sent',
      reason: 'credential',
    });
  }
  const deadline = last + Math.min(MAX_LOOKUP_MS, expiresAt - wall);
  const timeout = new AbortController();
  const signal = AbortSignal.any([options.signal, timeout.signal]);
  const remaining = () => {
    const now = performance.now();
    const currentWall = Date.now();
    if (
      signal.aborted ||
      !Number.isFinite(now) ||
      now < last ||
      now >= deadline ||
      !Number.isSafeInteger(currentWall) ||
      currentWall < 0 ||
      currentWall >= expiresAt
    )
      return 0;
    last = now;
    return Math.min(deadline - now, expiresAt - currentWall);
  };
  let dispatched = false;
  const cancelled = () =>
    new JumiaRetainedTransportError({
      phase: dispatched ? 'attempted' : 'not-sent',
      reason: 'cancelled',
    });
  if (!remaining()) throw cancelled();

  const attempt = createJumiaRetainedTransport(
    loaded,
    {
      connection: { ...loaded, environment: options.environment },
      signal,
      reserveVendorSlot: async (reservation) => {
        if (!remaining()) return null;
        const permit = await options.reserveVendorSlot(reservation);
        if (!permit || !remaining()) return null;
        return {
          consume: () =>
            !!remaining() && permit.consume() === true && !!remaining(),
        };
      },
      sendVendorAttempt: (url, init) => {
        if (!remaining()) throw cancelled();
        dispatched = true;
        return sendJumiaSingleHttpsAttempt(url, init);
      },
    },
    async (response) => {
      // Only HTTP 200 can carry a complete shops payload. Unexpected 2xx
      // responses are malformed, as are other retained response-reader failures.
      if (response.status !== 200) {
        discardJumiaPreflightBody(response.body);
        throw new JumiaRetainedTransportError({
          phase: 'attempted',
          reason: 'malformed',
        });
      }
      const read = await readBoundedJumiaPreflightJson(
        response,
        signal,
        remaining
      );
      if (read.kind !== 'json') {
        throw new JumiaRetainedTransportError({
          phase: 'attempted',
          reason: 'malformed',
        });
      }
      return read.body;
    }
  );
  const budget = remaining();
  if (!budget) throw cancelled();
  let onAbort: () => void = () => undefined;
  const interrupted = new Promise<never>((_resolve, reject) => {
    onAbort = () => reject(cancelled());
    signal.addEventListener('abort', onAbort, { once: true });
  });
  const timer = setTimeout(() => timeout.abort(), Math.ceil(budget));
  try {
    const json = await Promise.race([
      attempt('GET', '/shops', accessToken),
      interrupted,
    ]);
    const parsed = JumiaShopsResponseSchema.safeParse(json);
    if (!remaining()) throw cancelled();
    if (!parsed.success) {
      throw new JumiaRetainedTransportError({
        phase: 'attempted',
        reason: 'malformed',
      });
    }
    return parsed.data.shops;
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', onAbort);
  }
}
