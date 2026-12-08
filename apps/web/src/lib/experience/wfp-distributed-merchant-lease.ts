const DEFAULT_MERCHANT_LEASE_TTL_MS = 120_000;
const DEFAULT_MERCHANT_LEASE_MAX_WAIT_MS = 15_000;
const DEFAULT_MERCHANT_LEASE_POLL_MS = 25;

interface MerchantLeasePayload {
  leaseId: string;
  merchantId: string;
  expiresAtMs: number;
}

export interface MerchantLeaseGuard {
  verifyStillOwned: () => Promise<void>;
}

function parseLeasePayload(
  bytes: Uint8Array | null
): MerchantLeasePayload | null {
  if (!bytes) return null;
  try {
    const parsed = JSON.parse(new TextDecoder().decode(bytes)) as {
      leaseId?: unknown;
      merchantId?: unknown;
      expiresAtMs?: unknown;
    };
    if (
      typeof parsed?.leaseId === 'string' &&
      typeof parsed?.merchantId === 'string' &&
      typeof parsed?.expiresAtMs === 'number' &&
      Number.isFinite(parsed.expiresAtMs)
    ) {
      return {
        leaseId: parsed.leaseId,
        merchantId: parsed.merchantId,
        expiresAtMs: parsed.expiresAtMs,
      };
    }
    return null;
  } catch {
    return null;
  }
}

function delayMs(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

export function createInProcessMerchantQueue() {
  const merchantLocks = new Map<string, Promise<void>>();
  return async <T>(merchantId: string, fn: () => Promise<T>): Promise<T> => {
    const key = merchantId.toLowerCase();
    const prior = merchantLocks.get(key) ?? Promise.resolve();
    let releaseLock!: () => void;
    const current = new Promise<void>((resolve) => {
      releaseLock = resolve;
    });
    const chained = prior.then(() => current);
    merchantLocks.set(key, chained);
    await prior;
    try {
      return await fn();
    } finally {
      releaseLock();
      if (merchantLocks.get(key) === chained) merchantLocks.delete(key);
    }
  };
}

export async function withDistributedMerchantR2Lease<T>(options: {
  merchantId: string;
  getR2Object: (key: string) => Promise<Uint8Array | null>;
  getR2ObjectEtag: (key: string) => Promise<string | null> | string | null;
  putR2ObjectIfMatch: (
    key: string,
    bytes: Uint8Array,
    contentType: string,
    expectedEtag: string | null
  ) => Promise<boolean>;
  deleteR2Object?: (key: string) => Promise<void>;
  leaseTtlMs?: number;
  maxWaitMs?: number;
  pollMs?: number;
  fn: (guard: MerchantLeaseGuard) => Promise<T>;
}): Promise<T> {
  const normMerchantId = options.merchantId.trim().toLowerCase();
  const lockKey = `locks/merchants/${normMerchantId}.json`;
  const leaseId = crypto.randomUUID();
  const ttlMs = options.leaseTtlMs ?? DEFAULT_MERCHANT_LEASE_TTL_MS;
  const maxWaitMs = options.maxWaitMs ?? DEFAULT_MERCHANT_LEASE_MAX_WAIT_MS;
  const pollMs = options.pollMs ?? DEFAULT_MERCHANT_LEASE_POLL_MS;
  const enc = new TextEncoder();
  const deadlineMs = Date.now() + maxWaitMs;
  const encodeLease = (expiresAtMs: number) =>
    enc.encode(
      JSON.stringify({
        leaseId,
        merchantId: normMerchantId,
        expiresAtMs,
      } satisfies MerchantLeasePayload)
    );

  let currentEtag: string | null = null;
  let heldUntilMs = 0;
  let acquired = false;
  while (!acquired) {
    const nextExpiresAtMs = Date.now() + ttlMs;
    const lockBytes = encodeLease(nextExpiresAtMs);
    if (
      await options.putR2ObjectIfMatch(
        lockKey,
        lockBytes,
        'application/json; charset=utf-8',
        null
      )
    ) {
      currentEtag = await options.getR2ObjectEtag(lockKey);
      heldUntilMs = nextExpiresAtMs;
      acquired = true;
      break;
    }
    const existingBytes = await options.getR2Object(lockKey);
    if (existingBytes !== null) {
      const existingEtag = await options.getR2ObjectEtag(lockKey);
      const existingLease = parseLeasePayload(existingBytes);
      const reclaimExpiresMs = Date.now() + ttlMs;
      if (
        existingEtag &&
        (!existingLease || existingLease.expiresAtMs <= Date.now()) &&
        (await options.putR2ObjectIfMatch(
          lockKey,
          encodeLease(reclaimExpiresMs),
          'application/json; charset=utf-8',
          existingEtag
        ))
      ) {
        currentEtag = await options.getR2ObjectEtag(lockKey);
        heldUntilMs = reclaimExpiresMs;
        acquired = true;
        break;
      }
    }
    if (Date.now() >= deadlineMs)
      throw new Error('WFP_MERCHANT_LEASE_CONTENDED');
    await delayMs(pollMs);
  }

  let leaseLost = !currentEtag;
  let renewInFlight: Promise<boolean> = Promise.resolve(true);
  const renewNow = (): Promise<boolean> => {
    const next = renewInFlight.then(async () => {
      if (leaseLost || !currentEtag) return false;
      const renewedUntilMs = Date.now() + ttlMs;
      try {
        const ok = await options.putR2ObjectIfMatch(
          lockKey,
          encodeLease(renewedUntilMs),
          'application/json; charset=utf-8',
          currentEtag
        );
        if (!ok) {
          leaseLost = true;
          return false;
        }
        currentEtag = await options.getR2ObjectEtag(lockKey);
        if (!currentEtag) {
          leaseLost = true;
          return false;
        }
        heldUntilMs = renewedUntilMs;
        return true;
      } catch {
        if (Date.now() >= heldUntilMs) leaseLost = true;
        return !leaseLost;
      }
    });
    renewInFlight = next;
    return next;
  };

  const heartbeatIntervalMs = Math.max(50, Math.floor(ttlMs / 3));
  const timer = setInterval(() => {
    void renewNow();
  }, heartbeatIntervalMs);
  timer.unref?.();

  const guard: MerchantLeaseGuard = {
    async verifyStillOwned() {
      if (leaseLost || !(await renewNow())) {
        throw new Error('WFP_MERCHANT_LEASE_LOST');
      }
    },
  };

  try {
    return await options.fn(guard);
  } finally {
    clearInterval(timer);
    await renewInFlight.catch(() => false);
    if (!leaseLost && currentEtag) {
      try {
        await options.putR2ObjectIfMatch(
          lockKey,
          encodeLease(0),
          'application/json; charset=utf-8',
          currentEtag
        );
      } catch {
        // Lease expires automatically via `expiresAtMs` on release failure.
      }
    }
  }
}
